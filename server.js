const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const multer = require('multer');
const { run, get, getDocument, updateDocument } = require('./database');
const { parseResume } = require('./resumeParser');
const { extractPdfText } = require('./pdfText');
const { searchJobs, countJobs, lastFetchedAt, jobFacets } = require('./jobStore');
const { refreshJobs, isChromaUnreachable } = require('./jobFetcher');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = 'smart_job_tracker_secret_key_change_in_production';

// Middleware
app.use(cors());
app.use(express.json());
// The page is re-checked on every load, so browsers never run a stale copy after an update
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  }
}));

// Authentication Verification Middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    // Tokens issued before username logins have no username; their ids may now belong to someone else
    if (err || !user.username) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
};

// ==================== AUTH ROUTES ==================== //

const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,30}$/;

// 1. SIGNUP
app.post('/api/signup', async (req, res) => {
  const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
  const { password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  if (!USERNAME_PATTERN.test(username)) {
    return res.status(400).json({ error: 'Username must be 3-30 characters: letters, numbers, dots, dashes, or underscores.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await run(`INSERT INTO users (username, password) VALUES (?, ?)`, [username, hashedPassword]);

    const user = { id: result.lastID, username };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '2h' });
    res.status(201).json({ message: 'Account created successfully', token, user });
  } catch (err) {
    if (err.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'That username is already taken.' });
    }
    res.status(500).json({ error: 'Database error occurred.' });
  }
});

// 2. LOGIN
app.post('/api/login', async (req, res) => {
  const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
  const { password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  try {
    const user = await get(`SELECT id, username, password FROM users WHERE username = ?`, [username]);
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const userData = { id: user.id, username: user.username };
    const token = jwt.sign(userData, JWT_SECRET, { expiresIn: '2h' });
    res.json({ message: 'Login successful', token, user: userData });
  } catch (err) {
    res.status(500).json({ error: 'Database error occurred.' });
  }
});

// 3. GET CURRENT USER
// Checks the user still exists, so a token for a deleted account logs out
app.get('/api/me', authenticateToken, async (req, res) => {
  try {
    const user = await get(`SELECT id, username FROM users WHERE id = ? AND username = ?`, [req.user.id, req.user.username]);
    if (!user) {
      return res.status(401).json({ error: 'Account not found. Please log in again.' });
    }
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: 'Database error occurred.' });
  }
});

// ==================== PROFILE ROUTES ==================== //

const JOB_TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
const WORK_MODES = ['Remote', 'Hybrid', 'On-site', 'Open to any'];
const EXPERIENCE_LEVELS = ['Entry level', 'Mid level', 'Senior', 'Lead / Manager'];
// The uploaded PDF is kept in memory only: its text is parsed into the user's
// JSON document and the file itself is never saved.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (path.extname(file.originalname).toLowerCase() !== '.pdf') {
      return cb(new Error('Resume must be a PDF file.'));
    }
    cb(null, true);
  }
});

// Runs the resume upload and turns upload errors into 400 responses
const handleResumeUpload = (req, res, next) => {
  upload.single('resume')(req, res, (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'Resume must be 5 MB or smaller.' : err.message;
      return res.status(400).json({ error: message });
    }
    next();
  });
};

const countWords = (text) => (text ? text.split(/\s+/).filter(Boolean).length : 0);

const MAX_DESIRED_ROLES = 10;
const MAX_ROLE_LENGTH = 100;

// Validates the desired_roles form field (a JSON array of strings).
// Returns { roles } or { error }.
const cleanDesiredRoles = (input) => {
  let roles;
  try {
    roles = JSON.parse(input || '[]');
  } catch (err) {
    return { error: 'Invalid desired roles.' };
  }
  if (!Array.isArray(roles) || roles.some((role) => typeof role !== 'string')) {
    return { error: 'Invalid desired roles.' };
  }

  const seen = new Set();
  const unique = [];
  for (const role of roles.map((r) => r.trim().replace(/\s+/g, ' ')).filter(Boolean)) {
    if (!seen.has(role.toLowerCase())) {
      seen.add(role.toLowerCase());
      unique.push(role);
    }
  }
  if (!unique.length) return { error: 'Add at least one desired role.' };
  if (unique.length > MAX_DESIRED_ROLES) return { error: `You can add up to ${MAX_DESIRED_ROLES} desired roles.` };
  if (unique.some((role) => role.length > MAX_ROLE_LENGTH)) {
    return { error: `Each role must be ${MAX_ROLE_LENGTH} characters or fewer.` };
  }
  return { roles: unique };
};

// Same format SQLite's CURRENT_TIMESTAMP uses, e.g. "2026-10-12 22:15:03" (UTC)
const timestamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

// The profile as the browser sees it, with resume status worked out from the parsed resume
const publicProfile = (doc) => {
  if (!doc.profile) return null;
  return {
    ...doc.profile,
    resume_text_extracted: Boolean(doc.resume),
    resume_word_count: countWords(doc.resume && doc.resume.text)
  };
};

// 4. GET CURRENT USER'S PROFILE
app.get('/api/profile', authenticateToken, async (req, res) => {
  try {
    const doc = await getDocument(req.user.id);
    if (!doc) return res.status(404).json({ error: 'User not found.' });
    res.json({ profile: publicProfile(doc) });
  } catch (err) {
    res.status(500).json({ error: 'Database error occurred.' });
  }
});

// 5. CREATE OR UPDATE PROFILE (with optional resume upload)
app.post('/api/profile', authenticateToken, handleResumeUpload, async (req, res) => {
  const { desired_roles, job_type, work_mode, experience_level, preferred_location, desired_salary, skills } = req.body;

  const { roles, error: rolesError } = cleanDesiredRoles(desired_roles);
  if (rolesError) {
    return res.status(400).json({ error: rolesError });
  }
  if (job_type && !JOB_TYPES.includes(job_type)) {
    return res.status(400).json({ error: 'Invalid job type.' });
  }
  if (work_mode && !WORK_MODES.includes(work_mode)) {
    return res.status(400).json({ error: 'Invalid work mode.' });
  }
  if (experience_level && !EXPERIENCE_LEVELS.includes(experience_level)) {
    return res.status(400).json({ error: 'Invalid experience level.' });
  }

  let resume = null;
  if (req.file) {
    try {
      resume = parseResume(await extractPdfText(req.file.buffer));
    } catch (extractErr) {
      return res.status(400).json({ error: 'Could not read this PDF. Please check the file and try again.' });
    }
  }

  const clean = (value) => (typeof value === 'string' && value.trim()) || null;
  try {
    const doc = await updateDocument(req.user.id, (doc) => {
      if (!resume && !doc.resume) {
        const err = new Error('Please upload your resume.');
        err.status = 400;
        throw err;
      }
      // A new upload replaces the parsed resume; a preferences-only save keeps it
      if (resume) doc.resume = resume;
      doc.profile = {
        desired_roles: roles,
        job_type: clean(job_type),
        work_mode: clean(work_mode),
        experience_level: clean(experience_level),
        preferred_location: clean(preferred_location),
        desired_salary: clean(desired_salary),
        skills: clean(skills),
        resume_filename: req.file ? req.file.originalname : doc.profile && doc.profile.resume_filename,
        updated_at: timestamp()
      };
      return doc;
    });
    res.json({ message: 'Profile saved', profile: publicProfile(doc) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Database error occurred.' });
  }
});

// 6. GET CURRENT USER'S PARSED RESUME (candidate, skills, education, experience, projects, certifications, sections, text)
app.get('/api/resume', authenticateToken, async (req, res) => {
  try {
    const doc = await getDocument(req.user.id);
    if (!doc || !doc.resume) {
      return res.status(404).json({ error: 'No resume yet. Save your profile first.' });
    }
    res.json(doc.resume);
  } catch (err) {
    res.status(500).json({ error: 'Database error occurred.' });
  }
});

// ==================== APPLICATION ROUTES ==================== //

const APPLICATION_STATUSES = ['Wishlist', 'Applied', 'Interviewing', 'Offer', 'Rejected'];
const APPLICATION_FIELDS = ['company', 'position', 'location', 'status', 'date_applied', 'job_url', 'salary', 'notes'];

// Trims every field and returns an error message if the application is invalid
const cleanApplication = (input) => {
  const result = {};
  for (const field of APPLICATION_FIELDS) {
    const value = input[field];
    result[field] = typeof value === 'string' && value.trim() ? value.trim() : null;
  }
  result.status = result.status || 'Applied';

  if (!result.company || !result.position) {
    return { error: 'Company and position are required.' };
  }
  if (!APPLICATION_STATUSES.includes(result.status)) {
    return { error: 'Invalid status.' };
  }
  if (result.job_url && !/^https?:\/\//i.test(result.job_url)) {
    return { error: 'Job URL must start with http:// or https://' };
  }
  return { application: result };
};

// Sends the error's own status (400/404) when it has one, otherwise a 500
const sendApplicationError = (res, err) => {
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Database error occurred.' });
};

const findApplication = (doc, id) => {
  const app = (doc.applications || []).find((a) => a.id === Number(id));
  if (!app) {
    const err = new Error('Application not found.');
    err.status = 404;
    throw err;
  }
  return app;
};

// 7. GET USER'S APPLICATIONS (newest first)
app.get('/api/applications', authenticateToken, async (req, res) => {
  try {
    const doc = await getDocument(req.user.id);
    if (!doc) return res.status(404).json({ error: 'User not found.' });
    res.json({ applications: [...(doc.applications || [])].sort((a, b) => b.id - a.id) });
  } catch (err) {
    sendApplicationError(res, err);
  }
});

// 8. CREATE APPLICATION
app.post('/api/applications', authenticateToken, async (req, res) => {
  const { application: data, error } = cleanApplication(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    const application = await updateDocument(req.user.id, (doc) => {
      doc.applications = doc.applications || [];
      const id = doc.applications.reduce((max, a) => Math.max(max, a.id), 0) + 1;
      const created = { id, ...data, created_at: timestamp() };
      doc.applications.push(created);
      return created;
    });
    res.status(201).json({ message: 'Application added', application });
  } catch (err) {
    sendApplicationError(res, err);
  }
});

// 9. UPDATE APPLICATION (send only the fields that change)
app.patch('/api/applications/:id', authenticateToken, async (req, res) => {
  try {
    const application = await updateDocument(req.user.id, (doc) => {
      const existing = findApplication(doc, req.params.id);
      const { application: data, error } = cleanApplication({ ...existing, ...req.body });
      if (error) {
        const err = new Error(error);
        err.status = 400;
        throw err;
      }
      Object.assign(existing, data);
      return existing;
    });
    res.json({ message: 'Application updated', application });
  } catch (err) {
    sendApplicationError(res, err);
  }
});

// 10. DELETE APPLICATION
app.delete('/api/applications/:id', authenticateToken, async (req, res) => {
  try {
    await updateDocument(req.user.id, (doc) => {
      const existing = findApplication(doc, req.params.id);
      doc.applications = doc.applications.filter((a) => a !== existing);
    });
    res.json({ message: 'Application deleted' });
  } catch (err) {
    sendApplicationError(res, err);
  }
});

// ==================== JOB MATCH ROUTES ==================== //
// Job postings live in ChromaDB (refreshed daily below, or by `npm run
// jobs:fetch`); they are matched to the user by meaning, not keywords.

const MAX_MATCHES = 50;

// One search text per desired role, each followed by the resume's skills and
// recent job titles so jobs are ranked for this person, not just the role name.
// The embedding model reads only ~256 tokens, so the most telling parts go first.
const matchQueries = (doc) => {
  const resume = doc.resume || {};
  const skills = (resume.skills || []).slice(0, 25).join(', ');
  const titles = (resume.experience || []).slice(0, 3).map((job) => job.job_title).filter(Boolean).join(', ');
  const background = [
    skills && `Skills: ${skills}.`,
    titles && `Experience: ${titles}.`
  ].filter(Boolean).join(' ');
  const roles = (doc.profile && doc.profile.desired_roles) || [];
  if (!roles.length) return background ? [background] : [];
  return roles.map((role) => `${role}. ${background}`.trim());
};

// Reads ?field=, ?state= (two-letter) and ?workplace= (On-site | Hybrid | Remote)
// filters from a request; anything missing or malformed is ignored
const WORKPLACES = ['On-site', 'Hybrid', 'Remote'];
const jobFilters = (query) => {
  const text = (value) => (typeof value === 'string' ? value.trim().slice(0, 60) : '');
  const state = text(query.state).toUpperCase();
  const workplace = WORKPLACES.find((w) => w.toLowerCase() === text(query.workplace).toLowerCase());
  return {
    field: text(query.field) || undefined,
    state: /^[A-Z]{2}$/.test(state) ? state : undefined,
    workplace
  };
};

// 11. GET JOBS MATCHED TO THE USER (or to ?q= search text), best match first
app.get('/api/jobs/matches', authenticateToken, async (req, res) => {
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
  const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), MAX_MATCHES);

  let doc;
  try {
    doc = await getDocument(req.user.id);
    if (!doc) return res.status(404).json({ error: 'User not found.' });
  } catch (err) {
    return res.status(500).json({ error: 'Database error occurred.' });
  }

  const queries = search ? [search] : matchQueries(doc);
  if (!queries.length) {
    return res.status(400).json({ error: 'Save your profile first so we can match jobs to you.' });
  }

  try {
    const jobs = await searchJobs(queries, limit, jobFilters(req.query));
    // ?facets=1 also returns what can be filtered by (fields, states), with counts
    const filters = req.query.facets ? await jobFacets() : undefined;
    res.json({ jobs, total: await countJobs(), filters });
  } catch (err) {
    console.error('Job search failed:', err.message);
    res.status(503).json({ error: 'Job matching is unavailable. Make sure ChromaDB is running (npm start).' });
  }
});

// ==================== DAILY JOB REFRESH ==================== //
// While the server runs, it re-fetches the job postings every JOB_REFRESH_HOURS
// (default 24; 0 turns it off). On startup it fetches right away if the stored
// jobs are missing or older than that, otherwise it waits out the remainder,
// so restarting the server doesn't trigger extra fetches.

const HOUR_MS = 60 * 60 * 1000;
const refreshHours = Number(process.env.JOB_REFRESH_HOURS ?? 24);
const JOB_REFRESH_MS = (Number.isFinite(refreshHours) ? refreshHours : 24) * HOUR_MS;
const JOB_RETRY_MS = HOUR_MS;

const logJobs = (message) => console.log(`[jobs] ${message.trim()}`);

const scheduleJobRefresh = (delayMs) => {
  setTimeout(runJobRefresh, delayMs);
  logJobs(`Next job refresh at ${new Date(Date.now() + delayMs).toLocaleString()}`);
};

async function runJobRefresh() {
  try {
    const total = await refreshJobs({ log: logJobs });
    logJobs(`Job refresh done: ${total} jobs stored.`);
    scheduleJobRefresh(JOB_REFRESH_MS);
  } catch (err) {
    const reason = isChromaUnreachable(err) ? 'ChromaDB is not reachable' : err.message;
    console.error(`[jobs] Job refresh failed (${reason}). Trying again in 1 hour.`);
    scheduleJobRefresh(JOB_RETRY_MS);
  }
}

const startJobRefresh = async () => {
  if (JOB_REFRESH_MS <= 0) return;
  let fetchedAt = null;
  try {
    fetchedAt = await lastFetchedAt();
  } catch (err) {
    console.error('[jobs] Could not check the stored jobs (is ChromaDB running?). Trying again in 1 hour.');
    return scheduleJobRefresh(JOB_RETRY_MS);
  }
  const age = fetchedAt ? Date.now() - fetchedAt.getTime() : Infinity;
  if (age >= JOB_REFRESH_MS) {
    runJobRefresh();
  } else {
    scheduleJobRefresh(JOB_REFRESH_MS - age);
  }
};

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  startJobRefresh();
});