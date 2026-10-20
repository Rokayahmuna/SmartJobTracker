const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// Creates/connects to smart-job-tracker.db, or the file in DB_PATH (e.g. a
// throwaway database for testing, so tests never touch real accounts)
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'smart-job-tracker.db');
const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) {
    console.error('Error connecting to SQLite database:', err.message);
  } else {
    console.log(`Connected to SQLite database (${path.basename(DB_PATH)}).`);
  }
});

// Two tables:
//   users   - login only: username + bcrypt password hash
//   resumes - one row per user holding everything else as one JSON document:
//     {
//       profile:      { desired_roles, job_type, work_mode, ..., resume_filename, updated_at },
//       resume:       { candidate, skills, education, experience, sections, text },  // parsed from the PDF
//       applications: [ { id, company, position, status, ..., created_at } ]
//     }
//   Deleting a user deletes their resume row too.
const exec = (sql) => new Promise((resolve, reject) => {
  db.exec(sql, (err) => (err ? reject(err) : resolve()));
});
const all = (sql) => new Promise((resolve, reject) => {
  db.all(sql, (err, rows) => (err ? reject(err) : resolve(rows)));
});

const ready = (async () => {
  await exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL COLLATE NOCASE,
      password TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resumes (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      resume_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(resume_json))
    );
  `);

  // Older databases kept resume_json on the users table; move it over once
  const columns = await all(`PRAGMA table_info(users)`);
  if (columns.some((c) => c.name === 'resume_json')) {
    await exec(`
      BEGIN;
      INSERT OR IGNORE INTO resumes (user_id, resume_json) SELECT id, resume_json FROM users;
      ALTER TABLE users DROP COLUMN resume_json;
      COMMIT;
    `);
    console.log('Moved resume data from users into the resumes table.');
  }
})();
ready.catch((err) => console.error('Error setting up database tables:', err.message));

const run = (sql, params = []) => ready.then(() => new Promise((resolve, reject) => {
  db.run(sql, params, function (err) {
    if (err) return reject(err);
    resolve(this);
  });
}));
const get = (sql, params = []) => ready.then(() => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
}));

// Returns the user's JSON document, or null if the user doesn't exist
const getDocument = async (userId) => {
  const row = await get(
    `SELECT r.resume_json FROM users u LEFT JOIN resumes r ON r.user_id = u.id WHERE u.id = ?`,
    [userId]
  );
  return row ? JSON.parse(row.resume_json || '{}') : null;
};

// Reads the user's document, lets `change` modify it, and writes it back.
// Updates for the same user run one at a time, so two quick requests can't
// overwrite each other's changes. Resolves with whatever `change` returns.
const queues = new Map();
const updateDocument = (userId, change) => {
  const next = (queues.get(userId) || Promise.resolve()).catch(() => {}).then(async () => {
    const doc = await getDocument(userId);
    if (!doc) throw new Error('User not found.');
    const result = await change(doc);
    await run(
      `INSERT INTO resumes (user_id, resume_json) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET resume_json = excluded.resume_json`,
      [userId, JSON.stringify(doc)]
    );
    return result;
  });
  queues.set(userId, next);
  next.catch(() => {}).finally(() => {
    if (queues.get(userId) === next) queues.delete(userId);
  });
  return next;
};

module.exports = { db, ready, run, get, getDocument, updateDocument };
