// Fetches technology job postings from The Muse's free public API and stores
// each one (text + embedding vector + details) in ChromaDB. Used by
// `npm run jobs:fetch` and by the server's daily refresh.
// Each run replaces the stored jobs with the newly fetched ones, so postings
// that have closed drop out.
//
// The Muse API: https://www.themuse.com/developers/api/v2 (no key needed,
// 500 requests/hour). Each posting links back to its page on The Muse.
const { upsertJobs, removeJobsExcept, countJobs } = require('./jobStore');

const API_URL = 'https://www.themuse.com/api/public/jobs';
const CATEGORIES = ['Software Engineering', 'Computer and IT', 'Data and Analytics'];
// These categories also hold non-tech roles (mechanical engineers, actuaries,
// sales...), so a job is only kept when its title names a technology role
const TECH_TITLE = /\b(software|developer|programmer|data|database|analytics|machine learning|ml|mle|ai|genai|llm|devops|sre|cloud|cyber\w*|security|network|it|full[ -]?stack|front[ -]?end|back[ -]?end|web|mobile|ios|android|qa|sdet|automation|platform|salesforce|sap|sysadmin|systems administrator|help ?desk|architect|enterprise architect|embedded|firmware|asic|fpga|eda|game|ux|product manager|technical program manager)\b/i;
const NON_TECH_TITLE = /\b(civil|mechanical|electrical|propulsion|thermal|manufacturing|actuar\w*|sales|recruiter|sourcing|supply chain|supplier|equity|aml|kyc|workforce|journeyman|assistant)\b/i;
const isTechJob = (title) => TECH_TITLE.test(title) && !NON_TECH_TITLE.test(title);
const MAX_PAGES_PER_CATEGORY = 20;
const MAX_DESCRIPTION_CHARS = 6000;
const RETRIES = 3;
const BATCH_SIZE = 25;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Fetches one page of jobs, retrying a few times on network errors and 5xx/429
const fetchPage = async (category, page) => {
  const url = `${API_URL}?${new URLSearchParams({ category, page: String(page) })}`;
  for (let attempt = 1; ; attempt++) {
    try {
      // The API rejects requests that have no User-Agent
      const res = await fetch(url, { headers: { 'User-Agent': 'SmartJobTracker/1.0' } });
      if (res.ok) return await res.json();
      if (res.status < 500 && res.status !== 429) throw new Error(`HTTP ${res.status}`);
      if (attempt >= RETRIES) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (attempt >= RETRIES || /^HTTP 4/.test(err.message)) throw err;
    }
    await sleep(1000 * attempt);
  }
};

const decodeEntities = (text) => text
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
  .replace(/&rdquo;|&ldquo;/g, '"')
  .replace(/&mdash;|&ndash;/g, '-')
  .replace(/&#(\d+);/g, (match, code) => String.fromCharCode(Number(code)));

// Turns the posting's HTML into plain text, keeping list items and paragraphs on their own lines
const htmlToText = (html) => decodeEntities((html || '')
  .replace(/<li[^>]*>/gi, '\n• ')
  .replace(/<(br|\/p|\/div|\/h\d|\/ul|\/ol)[^>]*>/gi, '\n')
  .replace(/<[^>]+>/g, ''))
  .split('\n')
  .map((line) => line.replace(/\s+/g, ' ').trim())
  .filter(Boolean)
  .join('\n');

const toJob = (result, category, fetchedAt) => {
  const description = htmlToText(result.contents);
  return {
    id: `themuse-${result.id}`,
    title: result.name.trim(),
    company: result.company && result.company.name,
    location: (result.locations || []).map((l) => l.name).join('; '),
    level: (result.levels || []).map((l) => l.name).join(', '),
    category: (result.categories || []).map((c) => c.name).join(', ') || category,
    url: result.refs && result.refs.landing_page,
    published_at: result.publication_date,
    fetched_at: fetchedAt,
    source: 'The Muse',
    description: description.length > MAX_DESCRIPTION_CHARS
      ? `${description.slice(0, MAX_DESCRIPTION_CHARS)}…`
      : description
  };
};

// Takes pages from each category in turn so the jobs are a mix of all of them.
// The Muse lists one posting per office, so the same title at the same company
// is kept once with all its locations.
const collectJobs = async (target, log) => {
  const fetchedAt = new Date().toISOString();
  const jobs = new Map();
  const addJob = (job) => {
    const key = `${job.company}|${job.title}`.toLowerCase();
    const existing = jobs.get(key);
    if (existing) {
      const locations = new Set(existing.location.split('; ').filter(Boolean));
      job.location.split('; ').filter(Boolean).forEach((place) => locations.add(place));
      existing.location = [...locations].join('; ');
    } else if (jobs.size < target) {
      jobs.set(key, job);
    }
  };
  for (let page = 0; page < MAX_PAGES_PER_CATEGORY && jobs.size < target; page++) {
    for (const category of CATEGORIES) {
      if (jobs.size >= target) break;
      let data;
      try {
        data = await fetchPage(category, page);
      } catch (err) {
        log(`  Skipped ${category} page ${page}: ${err.message}`);
        continue;
      }
      for (const result of data.results || []) {
        const job = toJob(result, category, fetchedAt);
        if (job.title && job.company && job.url && isTechJob(job.title)) addJob(job);
      }
      log(`  ${category} page ${page}: ${jobs.size}/${target} jobs`);
    }
  }
  return [...jobs.values()];
};

// Fetches `target` jobs and replaces the stored ones with them. Resolves with
// how many jobs the collection now holds; rejects if nothing could be fetched
// or Chroma is unreachable (the stored jobs are then left as they were).
const refreshJobs = async ({ target = 100, log = console.log } = {}) => {
  log(`Fetching ${target} technology jobs from The Muse...`);
  const jobs = await collectJobs(target, log);
  if (!jobs.length) {
    throw new Error('No jobs were fetched. Check your internet connection and try again.');
  }

  log(`Embedding and storing ${jobs.length} jobs in ChromaDB (the first run downloads the embedding model)...`);
  for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
    await upsertJobs(jobs.slice(i, i + BATCH_SIZE));
    log(`  Stored ${Math.min(i + BATCH_SIZE, jobs.length)}/${jobs.length}`);
  }
  // Only after every new job is stored, so a failed run never empties the collection
  const removed = await removeJobsExcept(jobs.map((job) => job.id));
  if (removed) log(`  Removed ${removed} jobs from an earlier run`);
  return countJobs();
};

// True when the error means ChromaDB couldn't be reached
const isChromaUnreachable = (err) =>
  /fetch failed|ECONNREFUSED|connect/i.test(`${err.message} ${err.cause && err.cause.code}`);

module.exports = { refreshJobs, isChromaUnreachable };
