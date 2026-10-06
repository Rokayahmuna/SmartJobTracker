const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// Creates/connects to smart-job-tracker.db
const db = new sqlite3.Database(path.join(__dirname, 'smart-job-tracker.db'), (err) => {
  if (err) {
    console.error('Error connecting to SQLite database:', err.message);
  } else {
    console.log('Connected to SQLite database (smart-job-tracker.db).');
  }
});

// Initialize Users table
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Initialize Job Seeker Profiles table (one per user)
  db.run(`
    CREATE TABLE IF NOT EXISTS profiles (
      user_id INTEGER PRIMARY KEY,
      desired_role TEXT NOT NULL,
      job_type TEXT,
      work_mode TEXT,
      experience_level TEXT,
      preferred_location TEXT,
      desired_salary TEXT,
      skills TEXT,
      resume_filename TEXT,
      resume_path TEXT,
      resume_text TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // Add resume_text to profiles tables created before it existed.
  // profilesMigrated resolves once this column check is done.
  const profilesMigrated = new Promise((resolve) => {
    db.all(`PRAGMA table_info(profiles)`, (err, columns) => {
      if (!err && !columns.some((col) => col.name === 'resume_text')) {
        return db.run(`ALTER TABLE profiles ADD COLUMN resume_text TEXT`, () => resolve());
      }
      resolve();
    });
  });

  // Initialize Job Applications table
  db.run(`
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      company TEXT NOT NULL,
      position TEXT NOT NULL,
      location TEXT,
      status TEXT NOT NULL DEFAULT 'Applied',
      date_applied TEXT,
      job_url TEXT,
      salary TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // ---- Structured resume data (parsed from profiles.resume_text) ----
  // These tables are rebuilt from the resume on every profile save. ChromaDB
  // holds embeddings of the same content; its metadata points back here by
  // user_id and row id. vector_indexed_at is NULL until ChromaDB has the
  // current version, so indexing can be retried if ChromaDB was down.
  db.run(`
    CREATE TABLE IF NOT EXISTS candidates (
      user_id INTEGER PRIMARY KEY,
      full_name TEXT,
      email TEXT,
      phone TEXT,
      location TEXT,
      linkedin_url TEXT,
      github_url TEXT,
      summary TEXT,
      parsed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      vector_indexed_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS candidate_skills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL COLLATE NOCASE,
      category TEXT,
      source TEXT NOT NULL CHECK (source IN ('resume', 'profile')),
      UNIQUE (user_id, name),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS education (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      institution TEXT,
      degree TEXT,
      field_of_study TEXT,
      start_date TEXT,
      end_date TEXT,
      gpa TEXT,
      details TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS work_experience (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      job_title TEXT,
      company TEXT,
      location TEXT,
      start_date TEXT,
      end_date TEXT,
      is_current INTEGER NOT NULL DEFAULT 0,
      description TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_candidate_skills_user ON candidate_skills(user_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_education_user ON education(user_id)`);
  // Statements in db.serialize run in order, so this is the last schema step.
  // db.ready resolves once the whole schema is up to date.
  const tablesCreated = new Promise((resolve) => {
    db.run(`CREATE INDEX IF NOT EXISTS idx_work_experience_user ON work_experience(user_id)`, () => resolve());
  });
  db.ready = Promise.all([profilesMigrated, tablesCreated]);
});

module.exports = db;