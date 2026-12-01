// Works out how well a job fits a candidate, without any outside service:
//  - the candidate's experience level (from the profile, else from the resume's dates)
//  - each job's seniority (from its level label, title, and "5+ years" style requirements)
//  - a 0-100 fit score from resume skills, desired role, meaning (embedding) and level
// Jobs more senior than the candidate are dropped before scoring.

const LEVEL_NAMES = ['Entry level', 'Mid level', 'Senior', 'Lead / Manager'];
const THIS_YEAR = new Date().getFullYear();

// ---------- candidate ---------- //

const yearOf = (value) => {
  const match = typeof value === 'string' && value.match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
};

// Years of real work (internships don't count) from the earliest start to the latest end
const yearsOfExperience = (experience = []) => {
  const jobs = experience.filter((job) => !/\b(intern|internship|co-?op|trainee|apprentice)\b/i.test(job.job_title || ''));
  let start = Infinity;
  let end = -Infinity;
  for (const job of jobs) {
    const from = yearOf(job.start_date);
    const to = job.is_current ? THIS_YEAR : yearOf(job.end_date);
    if (from) start = Math.min(start, from);
    if (to || from) end = Math.max(end, to || from);
  }
  return Number.isFinite(start) && end >= start ? Math.min(end - start, 40) : 0;
};

// Rank 0 entry, 1 mid, 2 senior, 3 lead/manager
const candidateProfile = (doc, searchText = '') => {
  const resume = doc.resume || {};
  const profile = doc.profile || {};
  const years = yearsOfExperience(resume.experience);
  const stated = LEVEL_NAMES.indexOf(profile.experience_level);
  const inferred = years >= 8 ? 3 : years >= 5 ? 2 : years >= 2 ? 1 : 0;
  const roles = searchText ? [searchText] : (profile.desired_roles || []);
  return {
    rank: stated >= 0 ? stated : inferred,
    years,
    skills: (resume.skills || []).map((s) => String(s).toLowerCase().trim()).filter((s) => s.length > 1).slice(0, 40),
    roles
  };
};

// ---------- job seniority ---------- //

// Checked in order: "Associate Product Manager" is entry level, "Associate Director" is not
const TITLE_RANKS = [
  [3, /\b(director|vp|vice president|head of|principal|staff|distinguished|fellow|chief)\b/i],
  [2, /\b(senior|sr\.?|expert)\b/i],
  [0, /\b(intern|internship|co-?op|trainee|apprentice|junior|jr\.?|entry[- ]level|new grad|graduate|early career|associate)\b/i],
  [3, /\b(manager|lead|architect)\b/i]
];

const LABEL_RANKS = [
  [0, /intern|entry|junior|associate|graduate/i],
  [2, /^senior/i],
  [3, /lead|manager|staff|director|principal/i]
];

// Smallest "N+ years" the description asks for, or null
const requiredYears = (text = '') => {
  const found = [...text.matchAll(/(\d{1,2})\s*\+?\s*(?:-|to|–)?\s*(?:\d{1,2})?\s*\+?\s*years?/gi)].map((m) => Number(m[1]));
  const plausible = found.filter((n) => n >= 1 && n <= 20);
  return plausible.length ? Math.min(...plausible) : null;
};

// null when nothing says how senior the job is
const jobRank = (job) => {
  const label = LABEL_RANKS.find(([, pattern]) => pattern.test(job.level || ''));
  const title = TITLE_RANKS.find(([, pattern]) => pattern.test(job.title || ''));
  // A title that says "Senior" or "Intern" is more reliable than a broad label
  if (title) return title[0];
  if (label) return label[0];
  const years = requiredYears(job.description);
  if (years === null) return null;
  return years >= 8 ? 3 : years >= 5 ? 2 : years >= 3 ? 1 : 0;
};

// Keeps jobs at or below the candidate's level; an experienced candidate isn't shown internships
const levelFits = (job, candidate) => {
  const rank = jobRank(job);
  if (rank === null) return true;
  if (rank > candidate.rank) return false;
  if (candidate.rank >= 2 && /\b(intern|internship|co-?op)\b/i.test(`${job.title} ${job.level}`)) return false;
  return true;
};

// ---------- scoring ---------- //

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const STOP = new Set(['and', 'the', 'of', 'for', 'a', 'an', 'in', 'to', 'or']);
const stem = (word) => word.slice(0, 6);
const words = (text) => (text.toLowerCase().match(/[a-z0-9+#]+/g) || []).filter((w) => w.length > 1 && !STOP.has(w));

const skillScore = (job, candidate) => {
  if (!candidate.skills.length) return 0.5;
  const haystack = `${job.title} ${job.category || ''} ${job.description || ''}`.toLowerCase();
  const hits = candidate.skills.filter((skill) => {
    const pattern = /^[a-z0-9 ]+$/.test(skill)
      ? new RegExp(`\\b${escapeRegex(skill)}\\b`)
      : new RegExp(`(^|[^a-z0-9])${escapeRegex(skill)}($|[^a-z0-9])`);
    return pattern.test(haystack);
  }).length;
  // Three or four matching skills already makes a solid fit
  return Math.min(1, hits / Math.min(4, candidate.skills.length));
};

const roleScore = (job, candidate) => {
  if (!candidate.roles.length) return 0.5;
  const title = new Set(words(job.title).map(stem));
  return Math.max(...candidate.roles.map((role) => {
    const roleWords = words(role).map(stem);
    return roleWords.length ? roleWords.filter((w) => title.has(w)).length / roleWords.length : 0;
  }));
};

// job.score is the embedding similarity (0-100); real matches sit around 35-50
const meaningScore = (job) => Math.min(1, Math.max(0, (job.score - 28) / 22));

const levelScore = (job, candidate) => {
  const rank = jobRank(job);
  if (rank === null) return 0.6;
  return rank === candidate.rank ? 1 : rank === candidate.rank - 1 ? 0.8 : 0.5;
};

// 0-100, keeping the embedding score on the job as `semantic`
const fitScore = (job, candidate) => Math.round(100 * (
  0.30 * meaningScore(job) +
  0.30 * skillScore(job, candidate) +
  0.25 * roleScore(job, candidate) +
  0.15 * levelScore(job, candidate)
));

const scoreForCandidate = (jobs, candidate) => jobs
  .filter((job) => levelFits(job, candidate))
  .map((job) => ({ ...job, semantic: job.score, score: fitScore(job, candidate) }));

module.exports = { candidateProfile, scoreForCandidate, jobRank, levelFits, LEVEL_NAMES };
