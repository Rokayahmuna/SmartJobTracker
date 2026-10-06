// SQLite side of the resume data: candidates, candidate_skills, education,
// and work_experience. See database.js for the schema.
const db = require('./database');

const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function (err) {
    if (err) return reject(err);
    resolve(this);
  });
});
const get = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
});
const all = (sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
});

const transaction = async (work) => {
  await run('BEGIN IMMEDIATE');
  try {
    const result = await work();
    await run('COMMIT');
    return result;
  } catch (err) {
    await run('ROLLBACK').catch(() => {});
    throw err;
  }
};

// Splits the comma-separated skills the user typed on their profile
const splitProfileSkills = (skills) => (skills || '')
  .split(/[,;\n]/)
  .map((skill) => skill.trim())
  .filter(Boolean);

// Replaces everything stored for this user with freshly parsed resume data.
// Returns the saved rows (with their new ids) so ChromaDB can reference them.
const saveResumeData = (userId, parsed, { profileSkills, fallbackName, fallbackEmail } = {}) => transaction(async () => {
  const { candidate } = parsed;
  await run(`
    INSERT INTO candidates (user_id, full_name, email, phone, location, linkedin_url, github_url, summary,
                            parsed_at, vector_indexed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, NULL)
    ON CONFLICT(user_id) DO UPDATE SET
      full_name = excluded.full_name, email = excluded.email, phone = excluded.phone,
      location = excluded.location, linkedin_url = excluded.linkedin_url, github_url = excluded.github_url,
      summary = excluded.summary, parsed_at = CURRENT_TIMESTAMP, vector_indexed_at = NULL
  `, [userId, candidate.full_name || fallbackName || null, candidate.email || fallbackEmail || null,
    candidate.phone, candidate.location, candidate.linkedin_url, candidate.github_url, candidate.summary]);

  await run(`DELETE FROM candidate_skills WHERE user_id = ?`, [userId]);
  await run(`DELETE FROM education WHERE user_id = ?`, [userId]);
  await run(`DELETE FROM work_experience WHERE user_id = ?`, [userId]);

  // Profile skills first so they win over the same skill found in the resume
  const skillRows = [
    ...splitProfileSkills(profileSkills).map((name) => ({ name, category: null, source: 'profile' })),
    ...parsed.skills.map((skill) => ({ ...skill, source: 'resume' }))
  ];
  for (const skill of skillRows) {
    await run(`INSERT OR IGNORE INTO candidate_skills (user_id, name, category, source) VALUES (?, ?, ?, ?)`,
      [userId, skill.name, skill.category, skill.source]);
  }

  const education = [];
  for (const [index, entry] of parsed.education.entries()) {
    const result = await run(`
      INSERT INTO education (user_id, institution, degree, field_of_study, start_date, end_date, gpa, details, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [userId, entry.institution, entry.degree, entry.field_of_study, entry.start_date, entry.end_date,
      entry.gpa, entry.details, index]);
    education.push({ id: result.lastID, ...entry });
  }

  const experience = [];
  for (const [index, entry] of parsed.experience.entries()) {
    const result = await run(`
      INSERT INTO work_experience (user_id, job_title, company, location, start_date, end_date, is_current,
                                   description, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [userId, entry.job_title, entry.company, entry.location, entry.start_date, entry.end_date,
      entry.is_current ? 1 : 0, entry.description, index]);
    experience.push({ id: result.lastID, ...entry });
  }

  const skills = await all(`SELECT id, name, category, source FROM candidate_skills WHERE user_id = ? ORDER BY id`, [userId]);
  return { candidate, skills, education, experience };
});

const getResumeData = async (userId) => {
  const candidate = await get(`SELECT * FROM candidates WHERE user_id = ?`, [userId]);
  if (!candidate) return null;

  const [skills, education, experience] = await Promise.all([
    all(`SELECT id, name, category, source FROM candidate_skills WHERE user_id = ? ORDER BY id`, [userId]),
    all(`SELECT * FROM education WHERE user_id = ? ORDER BY sort_order`, [userId]),
    all(`SELECT * FROM work_experience WHERE user_id = ? ORDER BY sort_order`, [userId])
  ]);
  const { user_id, vector_indexed_at, ...info } = candidate;
  return {
    candidate: info,
    skills,
    education,
    experience: experience.map((row) => ({ ...row, is_current: Boolean(row.is_current) })),
    vector_indexed: vector_indexed_at !== null
  };
};

const markVectorIndexed = (userId) =>
  run(`UPDATE candidates SET vector_indexed_at = CURRENT_TIMESTAMP WHERE user_id = ?`, [userId]);

const isVectorIndexed = async (userId) => {
  const row = await get(`SELECT vector_indexed_at FROM candidates WHERE user_id = ?`, [userId]);
  return Boolean(row && row.vector_indexed_at);
};

// Profiles whose structured data is missing, older than the profile, or not yet in ChromaDB
const findUsersNeedingSync = async () => {
  const rows = await all(`
    SELECT p.user_id FROM profiles p
    LEFT JOIN candidates c ON c.user_id = p.user_id
    WHERE c.user_id IS NULL OR c.parsed_at < p.updated_at OR c.vector_indexed_at IS NULL
  `);
  return rows.map((row) => row.user_id);
};

module.exports = { saveResumeData, getResumeData, markVectorIndexed, isVectorIndexed, findUsersNeedingSync };
