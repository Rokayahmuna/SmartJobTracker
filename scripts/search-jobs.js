// Searches the job postings stored in ChromaDB by meaning, to check what is there.
//   npm run jobs:search -- "react frontend developer"
//   npm run jobs:search -- "machine learning python" 10
const { searchJobs, countJobs } = require('../jobStore');

const [query, limit] = process.argv.slice(2);

const main = async () => {
  const total = await countJobs();
  console.log(`job_postings holds ${total} jobs.`);
  if (!query) {
    console.log('Pass a search, e.g. npm run jobs:search -- "backend engineer"');
    return;
  }

  const jobs = await searchJobs(query, Number(limit) || 5);
  for (const job of jobs) {
    console.log(`\n[${job.score}% match] ${job.title} — ${job.company}`);
    console.log(`  ${[job.level, job.location].filter(Boolean).join(' · ')}`);
    console.log(`  ${job.url}`);
  }
};

main().catch((err) => {
  console.error(`Could not search ChromaDB: ${err.message}. Is it running (npm run chroma)?`);
  process.exit(1);
});
