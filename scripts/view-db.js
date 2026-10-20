// Pretty-prints each user with their resume_json (from the resumes table) expanded.
//   npm run db:view                    every user
//   npm run db:view -- alex            one user (by username)
//   npm run db:view -- alex resume     one part of their JSON: profile, resume, or applications
// Password hashes are never printed.
const { db, ready } = require('../database');

const [username, part] = process.argv.slice(2);

const sql = `SELECT u.id, u.username, r.resume_json FROM users u LEFT JOIN resumes r ON r.user_id = u.id
             ${username ? 'WHERE u.username = ?' : ''} ORDER BY u.id`;
ready.then(() => db.all(sql, username ? [username] : [], (err, rows) => {
  if (err) {
    console.error('Could not read the database:', err.message);
    process.exit(1);
  }
  if (!rows.length) {
    console.log(username ? `No user named "${username}".` : 'No users yet.');
    return db.close();
  }

  for (const row of rows) {
    const doc = JSON.parse(row.resume_json || '{}');
    const shown = part ? doc[part] : doc;
    console.log(`\n===== #${row.id} ${row.username} =====`);
    console.log(shown === undefined ? `(no "${part}" yet)` : JSON.stringify(shown, null, 2));
  }
  db.close();
})).catch(() => process.exit(1));
