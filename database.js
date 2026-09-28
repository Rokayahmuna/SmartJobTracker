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
  // db.ready resolves once the schema is up to date.
  db.ready = new Promise((resolve) => {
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
});

module.exports = db;