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
});

module.exports = db;