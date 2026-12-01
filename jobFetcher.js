// Gathers US job postings in every field from company career boards (and, when
// keys are set, USAJobs and Adzuna) and stores each one (text + embedding
// vector + details) in ChromaDB. Used by `npm run jobs:fetch` and by the
// server's daily refresh. Each run replaces the stored jobs with the newly
// fetched ones, so postings that have closed drop out.
//
// Steps: load every source -> keep only jobs with a US location -> tag each
// with a field and work type -> pick a balanced mix (so no one field or
// employer fills the list) -> fetch missing descriptions -> embed and store.
const { upsertJobs, removeJobsExcept, countJobs } = require('./jobStore');
const { sourceList } = require('./jobSources');
const { usPlaces, placesText } = require('./jobLocation');
const { classifyField } = require('./jobFields');
const { jobRank } = require('./jobFit');

const MAX_DESCRIPTION_CHARS = 6000;
const BATCH_SIZE = 25;
const SOURCE_CONCURRENCY = 8;
const DETAIL_CONCURRENCY = 8;
// No single employer may take more than this share of the stored jobs
const MAX_COMPANY_SHARE = 0.1;

// Runs `task` over `items`, `limit` at a time
const forEachLimited = async (items, limit, task) => {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await task(items[next++]);
  }));
};

const LEVELS = [
  [/\b(intern(ship)?|co-?op)\b/i, 'Internship'],
  [/\b(entry[ -]level|junior|jr\.?|new grad|graduate|apprentice)\b/i, 'Entry-level'],
  [/\b(senior|sr\.?)\b/i, 'Senior'],
  [/\b(staff|principal|distinguished)\b/i, 'Staff+'],
  [/\b(director|vp|vice president|head of|chief)\b/i, 'Director+'],
  [/\b(lead|manager|supervisor)\b/i, 'Lead / Manager']
];
const levelOf = (title) => (LEVELS.find(([pattern]) => pattern.test(title)) || [])[1] || '';

const workplaceOf = (job, places) => {
  if (job.workplace) return job.workplace;
  const text = (job.locations || []).map((l) => (typeof l === 'string' ? l : l.text)).join(' ');
  if (/hybrid/i.test(text)) return 'Hybrid';
  if (places.some((p) => p.remote)) return 'Remote';
  return 'On-site';
};

// Loads every source; one that fails is skipped (and counted) so the rest still run
const collectRaw = async (log) => {
  const sources = sourceList();
  const jobs = [];
  const failed = [];
  let loaded = 0;
  await forEachLimited(sources, SOURCE_CONCURRENCY, async (source) => {
    try {
      const result = await source.load();
      if (result === null) return;   // optional source without keys
      loaded++;
      jobs.push(...result);
    } catch (err) {
      failed.push(`${source.name} (${err.message})`);
    }
  });
  log(`  Read ${loaded} job boards, ${jobs.length} postings`);
  if (failed.length) log(`  Skipped ${failed.length} boards: ${failed.slice(0, 6).join(', ')}${failed.length > 6 ? ', ...' : ''}`);
  return jobs;
};

const sourceOf = (id) => {
  if (id.startsWith('usa-')) return 'USAJobs';
  if (id.startsWith('az-')) return 'Adzuna';
  return 'Company careers page';
};

// US-only, tagged, de-duplicated postings
const prepareJobs = (raw, fetchedAt) => {
  const seen = new Set();
  const prepared = [];
  for (const job of raw) {
    const title = (job.title || '').trim();
    const company = (job.company || '').trim();
    if (!title || !company || !job.url) continue;
    const places = usPlaces(job.locations);
    if (!places.length) continue;
    const states = [...new Set(places.map((p) => p.state).filter(Boolean))];
    const key = `${company}|${title}|${[...states].sort().join(',')}|${places[0].city}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    prepared.push({
      id: job.id,
      title,
      company,
      location: placesText(places),
      city: (places.find((p) => p.city) || {}).city || '',
      state: states[0] || '',
      states,
      workplace: workplaceOf(job, places),
      level: job.level || levelOf(title),
      type: job.type || '',
      field: classifyField({ title, department: job.department }),
      category: (job.department || '').split(',')[0].trim(),
      url: job.url,
      published_at: job.published_at || '',
      fetched_at: fetchedAt,
      source: sourceOf(job.id),
      text: job.text,
      loadText: job.loadText
    });
  }
  return prepared;
};

// Picks `target` jobs, evenly across fields, and within a field evenly across
// employers (newest first), so the result is a real mix of work and companies.
const selectBalanced = (jobs, target) => {
  const byField = new Map();
  for (const job of jobs) {
    if (!byField.has(job.field)) byField.set(job.field, new Map());
    const companies = byField.get(job.field);
    if (!companies.has(job.company)) companies.set(job.company, []);
    companies.get(job.company).push(job);
  }
  // Each field becomes one list that alternates between its employers
  // The vague "Other" bucket only fills whatever room the real fields leave
  const queues = [...byField.entries()].sort(([a], [b]) => (a === 'Other') - (b === 'Other')).map(([, companies]) => {
    const lists = [...companies.values()]
      .map((list) => list.sort((a, b) => String(b.published_at).localeCompare(String(a.published_at))));
    const order = [];
    for (let i = 0; lists.some((list) => i < list.length); i++) {
      for (const list of lists) if (i < list.length) order.push(list[i]);
    }
    return { order, at: 0, other: !!companies.values().next().value[0] && companies.values().next().value[0].field === 'Other' };
  });

  const companyCap = Math.max(5, Math.ceil(target * MAX_COMPANY_SHARE));
  const perCompany = new Map();
  const chosen = [];
  let progressed = true;
  while (chosen.length < target && progressed) {
    progressed = false;
    for (const queue of queues) {
      if (chosen.length >= target) break;
      if (queue.other && queues.some((q) => !q.other && q.at < q.order.length)) continue;
      while (queue.at < queue.order.length) {
        const job = queue.order[queue.at++];
        if ((perCompany.get(job.company) || 0) >= companyCap) continue;
        perCompany.set(job.company, (perCompany.get(job.company) || 0) + 1);
        chosen.push(job);
        progressed = true;
        break;
      }
    }
  }
  return chosen;
};

// Fetches descriptions for jobs whose board lists them separately
const fillDescriptions = async (jobs, log) => {
  const missing = jobs.filter((job) => !job.text && job.loadText);
  if (missing.length) log(`  Loading ${missing.length} job descriptions...`);
  await forEachLimited(missing, DETAIL_CONCURRENCY, async (job) => {
    try {
      job.text = await job.loadText();
    } catch (err) {
      job.text = '';
    }
  });
  for (const job of jobs) {
    const text = job.text || '';
    job.description = text.length > MAX_DESCRIPTION_CHARS ? `${text.slice(0, MAX_DESCRIPTION_CHARS)}…` : text;
    delete job.text;
    delete job.loadText;
  }
};

// Fetches `target` jobs and replaces the stored ones with them. Resolves with
// how many jobs the collection now holds; rejects if nothing could be fetched
// or Chroma is unreachable (the stored jobs are then left as they were).
const refreshJobs = async ({ target = 1200, log = console.log } = {}) => {
  log(`Fetching up to ${target} US jobs across all fields...`);
  const fetchedAt = new Date().toISOString();
  const raw = await collectRaw(log);
  const usJobs = prepareJobs(raw, fetchedAt);
  log(`  ${usJobs.length} of them are in the US`);
  if (!usJobs.length) {
    throw new Error('No US jobs were fetched. The job boards may be down or blocking requests (see the "Skipped" line above), or check your internet connection.');
  }

  // Most postings are senior, which would bury entry-level jobseekers. Reserve
  // most of the room for entry/mid roles (and ones that don't say), the rest for senior+.
  const isJunior = (job) => { const rank = jobRank(job); return rank === null || rank <= 1; };
  const junior = usJobs.filter(isJunior);
  const senior = usJobs.filter((job) => !isJunior(job));
  const juniorTarget = Math.min(junior.length, Math.round(target * 0.7));
  const jobs = [
    ...selectBalanced(junior, juniorTarget),
    ...selectBalanced(senior, target - juniorTarget)
  ];
  log(`  ${junior.length} entry/mid-level postings available, ${senior.length} senior+`);
  await fillDescriptions(jobs, log);
  const fields = {};
  jobs.forEach((job) => { fields[job.field] = (fields[job.field] || 0) + 1; });
  log(`  Chose ${jobs.length} jobs: ${Object.entries(fields).sort((a, b) => b[1] - a[1]).map(([f, n]) => `${f} ${n}`).join(', ')}`);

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
  /fetch failed|ECONNREFUSED|Failed to connect to chromadb/i.test(`${err.message} ${err.cause && err.cause.code}`);

module.exports = { refreshJobs, isChromaUnreachable };
