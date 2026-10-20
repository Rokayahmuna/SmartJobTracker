// Fetches technology job postings from The Muse and stores them in ChromaDB
// right now (the server also does this by itself every 24 hours).
//   npm run jobs:fetch            100 jobs
//   npm run jobs:fetch -- 250     any other number
// Needs Chroma running first (`npm run chroma`, or `npm start`), unless
// CHROMA_API_KEY points it at Chroma Cloud.
const { refreshJobs, isChromaUnreachable } = require('../jobFetcher');

const target = Number(process.argv[2]) || 100;

refreshJobs({ target })
  .then((total) => console.log(`Done. The job_postings collection now holds ${total} jobs.`))
  .catch((err) => {
    console.error(isChromaUnreachable(err)
      ? 'Could not reach ChromaDB. Start it first with `npm run chroma` (or `npm start`) and run this again.'
      : `Failed: ${err.message}`);
    process.exit(1);
  });
