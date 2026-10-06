const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const fs = require('fs');
const multer = require('multer');
const { PdfReader } = require('pdfreader');
const db = require('./database');
const resumeStore = require('./resumeStore');
const { syncResume, syncPendingResumes, searchResume } = require('./resumeSync');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = 'smart_job_tracker_secret_key_change_in_production';

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Authentication Verification Middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
};

// ==================== AUTH ROUTES ==================== //

// 1. SIGNUP
app.post('/api/signup', async (req, res) => {
  const { name, email, password } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ error: 'All fields are required.' });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const query = `INSERT INTO users (name, email, password) VALUES (?, ?, ?)`;

    db.run(query, [name.trim(), email.toLowerCase().trim(), hashedPassword], function (err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint failed')) {
          return res.status(409).json({ error: 'An account with this email already exists.' });
        }
        return res.status(500).json({ error: 'Database error occurred.' });
      }

      const user = { id: this.lastID, name: name.trim(), email: email.toLowerCase().trim() };
      const token = jwt.sign(user, JWT_SECRET, { expiresIn: '2h' });

      res.status(201).json({
        message: 'Account created successfully',
        token,
        user
      });
    });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// 2. LOGIN
app.post('/api/login', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const query = `SELECT * FROM users WHERE email = ?`;
  db.get(query, [email.toLowerCase().trim()], async (err, user) => {
    if (err) {
      return res.status(500).json({ error: 'Database error occurred.' });
    }
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const userData = { id: user.id, name: user.name, email: user.email };
    const token = jwt.sign(userData, JWT_SECRET, { expiresIn: '2h' });

    res.json({
      message: 'Login successful',
      token,
      user: userData
    });
  });
});

// 3. GET CURRENT USER
app.get('/api/me', authenticateToken, (req, res) => {
  res.json({ user: req.user });
});

// ==================== PROFILE ROUTES ==================== //

const JOB_TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
const WORK_MODES = ['Remote', 'Hybrid', 'On-site', 'Open to any'];
const EXPERIENCE_LEVELS = ['Entry level', 'Mid level', 'Senior', 'Lead / Manager'];
const RESUME_EXTENSIONS = ['.pdf', '.doc', '.docx'];
const UPLOAD_DIR = path.join(__dirname, 'uploads');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${req.user.id}-${Date.now()}${ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!RESUME_EXTENSIONS.includes(ext)) {
      return cb(new Error('Resume must be a PDF, DOC, or DOCX file.'));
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

const removeFile = (filePath) => {
  if (filePath) fs.unlink(filePath, () => {});
};

// pdfreader reports x/y in page units (16pt each) and width (w) in pixels at 96dpi
const PX_PER_PAGE_UNIT = 16 * (96 / 72);
const SAME_LINE_TOLERANCE = 0.3; // page units
const WORD_GAP = 0.1;            // page units; smaller gaps are kerning inside a word

// Joins one page's text items into lines, top to bottom and left to right
const pageItemsToText = (items) => {
  const lines = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(item.y - line.y) <= SAME_LINE_TOLERANCE) {
      line.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  return lines.map(({ items: lineItems }) => {
    lineItems.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEnd = null;
    for (const item of lineItems) {
      const gap = prevEnd === null ? 0 : item.x - prevEnd;
      if (gap > WORD_GAP && !/\s$/.test(text) && !/^\s/.test(item.text)) text += ' ';
      text += item.text;
      prevEnd = item.x + (item.w || 0) / PX_PER_PAGE_UNIT;
    }
    return text.trim();
  }).filter(Boolean).join('\n');
};

// Extracts all text from a PDF resume using pdfreader. Returns null for non-PDF
// files, and rejects if the PDF is damaged or unreadable.
const extractResumeText = async (filePath) => {
  if (path.extname(filePath).toLowerCase() !== '.pdf') return null;
  const buffer = await fs.promises.readFile(filePath);

  return new Promise((resolve, reject) => {
    const pages = [];
    let settled = false;

    new PdfReader().parseBuffer(buffer, (err, item) => {
      if (settled) return;
      if (err) {
        settled = true;
        return reject(new Error(err.parserError || String(err)));
      }
      if (!item) {
        settled = true;
        return resolve(pages.map(pageItemsToText).filter(Boolean).join('\n\n'));
      }
      if (item.page) {
        pages.push([]);
      } else if (item.text !== undefined && pages.length) {
        pages[pages.length - 1].push(item);
      }
    });
  });
};

const countWords = (text) => (text ? text.split(/\s+/).filter(Boolean).length : 0);

const MAX_DESIRED_ROLES = 10;
const MAX_ROLE_LENGTH = 100;

// profiles.desired_role holds a JSON array of roles. Profiles saved before
// multiple roles were allowed hold a single plain-text role.
const parseDesiredRoles = (value) => {
  if (!value) return [];
  try {
    const roles = JSON.parse(value);
    if (Array.isArray(roles)) return roles;
  } catch (err) {
    // Not JSON: an older single-role profile
  }
  return [value];
};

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

// Strips server-only fields before sending a profile to the browser
const publicProfile = (row) => {
  if (!row) return null;
  const { resume_path, resume_text, desired_role, ...profile } = row;
  profile.desired_roles = parseDesiredRoles(desired_role);
  profile.resume_text_extracted = resume_text !== null && resume_text !== undefined;
  profile.resume_word_count = countWords(resume_text);
  return profile;
};

// 4. GET CURRENT USER'S PROFILE
app.get('/api/profile', authenticateToken, (req, res) => {
  db.get(`SELECT * FROM profiles WHERE user_id = ?`, [req.user.id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: 'Database error occurred.' });
    }
    res.json({ profile: publicProfile(row) });
  });
});

// 5. CREATE OR UPDATE PROFILE (with optional resume upload)
app.post('/api/profile', authenticateToken, handleResumeUpload, (req, res) => {
  const { desired_roles, job_type, work_mode, experience_level, preferred_location, desired_salary, skills } = req.body;
  const uploadedPath = req.file && req.file.path;

  const fail = (status, error) => {
    removeFile(uploadedPath);
    res.status(status).json({ error });
  };

  const { roles, error: rolesError } = cleanDesiredRoles(desired_roles);
  if (rolesError) {
    return fail(400, rolesError);
  }
  if (job_type && !JOB_TYPES.includes(job_type)) {
    return fail(400, 'Invalid job type.');
  }
  if (work_mode && !WORK_MODES.includes(work_mode)) {
    return fail(400, 'Invalid work mode.');
  }
  if (experience_level && !EXPERIENCE_LEVELS.includes(experience_level)) {
    return fail(400, 'Invalid experience level.');
  }

  db.get(`SELECT resume_path FROM profiles WHERE user_id = ?`, [req.user.id], async (err, existing) => {
    if (err) {
      return fail(500, 'Database error occurred.');
    }
    if (!req.file && !(existing && existing.resume_path)) {
      return fail(400, 'Please upload your resume.');
    }

    let resumeText = null;
    if (req.file) {
      try {
        resumeText = await extractResumeText(uploadedPath);
      } catch (extractErr) {
        return fail(400, 'Could not read this PDF. Please check the file and try again.');
      }
    }

    const clean = (value) => (value && value.trim()) || null;
    // resume_text follows the file: a new upload replaces it, a profile-only save keeps it
    const query = `
      INSERT INTO profiles (user_id, desired_role, job_type, work_mode, experience_level, preferred_location,
                            desired_salary, skills, resume_filename, resume_path, resume_text, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id) DO UPDATE SET
        desired_role = excluded.desired_role,
        job_type = excluded.job_type,
        work_mode = excluded.work_mode,
        experience_level = excluded.experience_level,
        preferred_location = excluded.preferred_location,
        desired_salary = excluded.desired_salary,
        skills = excluded.skills,
        resume_filename = COALESCE(excluded.resume_filename, profiles.resume_filename),
        resume_text = CASE WHEN excluded.resume_path IS NOT NULL THEN excluded.resume_text ELSE profiles.resume_text END,
        resume_path = COALESCE(excluded.resume_path, profiles.resume_path),
        updated_at = CURRENT_TIMESTAMP
    `;
    const values = [
      req.user.id,
      JSON.stringify(roles),
      clean(job_type),
      clean(work_mode),
      clean(experience_level),
      clean(preferred_location),
      clean(desired_salary),
      clean(skills),
      req.file ? req.file.originalname : null,
      uploadedPath || null,
      resumeText
    ];

    db.run(query, values, async (err) => {
      if (err) {
        return fail(500, 'Database error occurred.');
      }
      // A new resume replaces the old one, so delete the old file
      if (req.file && existing && existing.resume_path) {
        removeFile(existing.resume_path);
      }

      // Rebuild the structured resume tables and ChromaDB embeddings. The profile
      // itself is already saved, so a failure here is logged and retried at startup.
      try {
        await syncResume(req.user.id);
      } catch (syncErr) {
        console.error(`Resume sync failed for user ${req.user.id}:`, syncErr.message);
      }

      db.get(`SELECT * FROM profiles WHERE user_id = ?`, [req.user.id], (err, row) => {
        if (err) {
          return res.status(500).json({ error: 'Database error occurred.' });
        }
        res.json({ message: 'Profile saved', profile: publicProfile(row) });
      });
    });
  });
});

// 6. DOWNLOAD CURRENT USER'S RESUME
app.get('/api/profile/resume', authenticateToken, (req, res) => {
  db.get(`SELECT resume_filename, resume_path FROM profiles WHERE user_id = ?`, [req.user.id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: 'Database error occurred.' });
    }
    if (!row || !row.resume_path || !fs.existsSync(row.resume_path)) {
      return res.status(404).json({ error: 'No resume uploaded.' });
    }
    res.download(row.resume_path, row.resume_filename);
  });
});

// 6b. GET TEXT EXTRACTED FROM CURRENT USER'S RESUME
app.get('/api/profile/resume-text', authenticateToken, (req, res) => {
  db.get(`SELECT resume_text FROM profiles WHERE user_id = ?`, [req.user.id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: 'Database error occurred.' });
    }
    if (!row || row.resume_text === null) {
      return res.status(404).json({ error: 'No extracted resume text.' });
    }
    res.json({ text: row.resume_text, word_count: countWords(row.resume_text) });
  });
});

// 6c. GET STRUCTURED RESUME DATA (parsed from the resume, stored in SQLite)
app.get('/api/resume', authenticateToken, async (req, res) => {
  try {
    const data = await resumeStore.getResumeData(req.user.id);
    if (!data) {
      return res.status(404).json({ error: 'No resume data yet. Save your profile first.' });
    }
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: 'Database error occurred.' });
  }
});

// 6d. SEMANTIC SEARCH OVER CURRENT USER'S RESUME (ChromaDB, results joined to SQLite rows)
app.get('/api/resume/search', authenticateToken, async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 20);

  if (!query) {
    return res.status(400).json({ error: 'Search query (q) is required.' });
  }
  if (query.length > 500) {
    return res.status(400).json({ error: 'Search query must be 500 characters or fewer.' });
  }

  try {
    const results = await searchResume(req.user.id, query, limit);
    res.json({ query, results });
  } catch (err) {
    console.error('Resume search failed:', err.message);
    res.status(503).json({ error: 'Semantic search is unavailable. Make sure ChromaDB is running (npm run chroma).' });
  }
});

// Extracts text for PDF resumes uploaded before text extraction existed
const backfillResumeText = () => new Promise((resolve) => {
  const query = `SELECT user_id, resume_path FROM profiles WHERE resume_text IS NULL AND lower(resume_path) LIKE '%.pdf'`;
  db.all(query, async (err, rows) => {
    if (err) {
      console.error('Resume text backfill failed:', err.message);
      return resolve();
    }
    let extracted = 0;
    for (const row of rows) {
      try {
        const text = await extractResumeText(row.resume_path);
        await new Promise((done, fail) => db.run(`UPDATE profiles SET resume_text = ? WHERE user_id = ?`,
          [text, row.user_id], (updateErr) => (updateErr ? fail(updateErr) : done())));
        await syncResume(row.user_id);
        extracted++;
      } catch (extractErr) {
        console.error(`Could not extract text for user ${row.user_id}:`, extractErr.message);
      }
    }
    if (extracted) console.log(`Extracted text from ${extracted} existing resume(s).`);
    resolve();
  });
});
db.ready
  .then(backfillResumeText)
  .then(syncPendingResumes)
  .catch((err) => console.error('Resume sync at startup failed:', err.message));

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

// 7. GET USER'S APPLICATIONS
app.get('/api/applications', authenticateToken, (req, res) => {
  const query = `SELECT * FROM applications WHERE user_id = ? ORDER BY created_at DESC, id DESC`;
  db.all(query, [req.user.id], (err, rows) => {
    if (err) {
      return res.status(500).json({ error: 'Database error occurred.' });
    }
    res.json({ applications: rows });
  });
});

// 8. CREATE APPLICATION
app.post('/api/applications', authenticateToken, (req, res) => {
  const { application: data, error } = cleanApplication(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  const query = `INSERT INTO applications (user_id, company, position, location, status, date_applied, job_url, salary, notes)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const values = [req.user.id, ...APPLICATION_FIELDS.map((field) => data[field])];

  db.run(query, values, function (err) {
    if (err) {
      return res.status(500).json({ error: 'Database error occurred.' });
    }
    db.get(`SELECT * FROM applications WHERE id = ?`, [this.lastID], (err, row) => {
      if (err) {
        return res.status(500).json({ error: 'Database error occurred.' });
      }
      res.status(201).json({ message: 'Application added', application: row });
    });
  });
});

// 9. UPDATE APPLICATION (send only the fields that change)
app.patch('/api/applications/:id', authenticateToken, (req, res) => {
  db.get(`SELECT * FROM applications WHERE id = ? AND user_id = ?`, [req.params.id, req.user.id], (err, existing) => {
    if (err) {
      return res.status(500).json({ error: 'Database error occurred.' });
    }
    if (!existing) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    const { application: data, error } = cleanApplication({ ...existing, ...req.body });
    if (error) {
      return res.status(400).json({ error });
    }

    const query = `UPDATE applications SET ${APPLICATION_FIELDS.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`;
    const values = [...APPLICATION_FIELDS.map((field) => data[field]), existing.id];

    db.run(query, values, (err) => {
      if (err) {
        return res.status(500).json({ error: 'Database error occurred.' });
      }
      db.get(`SELECT * FROM applications WHERE id = ?`, [existing.id], (err, row) => {
        if (err) {
          return res.status(500).json({ error: 'Database error occurred.' });
        }
        res.json({ message: 'Application updated', application: row });
      });
    });
  });
});

// 10. DELETE APPLICATION
app.delete('/api/applications/:id', authenticateToken, (req, res) => {
  db.run(`DELETE FROM applications WHERE id = ? AND user_id = ?`, [req.params.id, req.user.id], function (err) {
    if (err) {
      return res.status(500).json({ error: 'Database error occurred.' });
    }
    if (this.changes === 0) {
      return res.status(404).json({ error: 'Application not found.' });
    }
    res.json({ message: 'Application deleted' });
  });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});