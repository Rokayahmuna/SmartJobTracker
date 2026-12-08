// ChromaDB store for job postings: one record per job holding the posting text,
// its embedding vector, and its details as metadata. Filled by jobFetcher.js
// (daily from the server, or `npm run jobs:fetch`) and searched by the server
// to match jobs to a resume.
//
// Embeddings are computed locally with all-MiniLM-L6-v2. By default this talks
// to a local Chroma server (`npm run chroma`); set CHROMA_API_KEY (plus
// CHROMA_TENANT and CHROMA_DATABASE) to use Chroma Cloud at trychroma.com instead.
const { ChromaClient, CloudClient } = require('chromadb');
const { DefaultEmbeddingFunction } = require('@chroma-core/default-embed');

const COLLECTION_NAME = 'job_postings';

const client = process.env.CHROMA_API_KEY
  ? new CloudClient()
  : new ChromaClient({
    host: process.env.CHROMA_HOST || 'localhost',
    port: Number(process.env.CHROMA_PORT) || 8000
  });
const embeddingFunction = new DefaultEmbeddingFunction();

let collectionPromise = null;

// Connects lazily and retries on the next call if Chroma was unreachable
const getCollection = () => {
  if (!collectionPromise) {
    collectionPromise = client.getOrCreateCollection({
      name: COLLECTION_NAME,
      embeddingFunction,
      configuration: { hnsw: { space: 'cosine' } }
    }).catch((err) => {
      collectionPromise = null;
      throw err;
    });
  }
  return collectionPromise;
};

// The text that gets embedded: the key facts first, since the model only reads
// the first ~256 tokens, then the description after a blank line
const jobDocument = (job) => {
  const header = [
    `${job.title} at ${job.company}`,
    job.level && `Level: ${job.level}`,
    job.location && `Location: ${job.location}`,
    job.category && `Category: ${job.category}`
  ].filter(Boolean).join('\n');
  return `${header}\n\n${job.description || ''}`;
};

// Chroma metadata values must be strings, numbers, or booleans (no nulls)
// Each US state a job is in also gets a `st_XX: true` flag, because Chroma can't
// search inside a list: that is what lets "Texas" find jobs in several states.
const jobMetadata = (job) => ({
  ...Object.fromEntries(
    ['title', 'company', 'location', 'level', 'category', 'url', 'published_at', 'fetched_at', 'source',
      'field', 'city', 'state', 'workplace', 'type']
      .map((key) => [key, job[key] || ''])
  ),
  ...Object.fromEntries((job.states || []).map((state) => [`st_${state}`, true]))
});

// Inserts or updates jobs (by id), embedding each one. Returns how many were stored.
const upsertJobs = async (jobs) => {
  if (!jobs.length) return 0;
  const collection = await getCollection();
  await collection.upsert({
    ids: jobs.map((job) => job.id),
    documents: jobs.map(jobDocument),
    metadatas: jobs.map(jobMetadata)
  });
  return jobs.length;
};

// Deletes every stored job whose id isn't in `keepIds`. Returns how many were deleted.
const removeJobsExcept = async (keepIds) => {
  const collection = await getCollection();
  const keep = new Set(keepIds);
  const { ids } = await collection.get({ include: [] });
  const stale = ids.filter((id) => !keep.has(id));
  if (stale.length) await collection.delete({ ids: stale });
  return stale.length;
};

const countJobs = async () => (await getCollection()).count();

// When the stored jobs were fetched (every job in a run shares the time), as a
// Date, or null if there are no jobs or they predate fetched_at
const lastFetchedAt = async () => {
  const { metadatas } = await (await getCollection()).get({ limit: 1, include: ['metadatas'] });
  const fetchedAt = metadatas[0] && metadatas[0].fetched_at;
  return fetchedAt ? new Date(fetchedAt) : null;
};

// Returns the jobs closest in meaning to `texts` (one search text or several,
// e.g. one per desired role), best first. Each job gets a 0-100 match score
// (cosine similarity) from whichever text it matched best.
// Narrows a search to jobs in a field, a state, and/or a work type
// (On-site / Hybrid / Remote); anything left out isn't filtered.
const buildWhere = ({ field, state, workplace } = {}) => {
  const clauses = [];
  if (field) clauses.push({ field });
  if (state && /^[A-Za-z]{2}$/.test(state)) clauses.push({ [`st_${state.toUpperCase()}`]: true });
  if (workplace) clauses.push({ workplace });
  if (!clauses.length) return undefined;
  return clauses.length === 1 ? clauses[0] : { $and: clauses };
};

// Keeps jobs whose text contains every keyword. Chroma's $contains is
// case-sensitive, so each word is tried as typed, lower, Capitalized and UPPER.
// `keywords` is a string ("Python SQL") or a list of words/phrases.
const caseVariants = (word) =>
  [...new Set([word, word.toLowerCase(), word[0].toUpperCase() + word.slice(1).toLowerCase(), word.toUpperCase()])];
const toWords = (value) => (Array.isArray(value) ? value : String(value || '').split(/[\s,]+/))
  .map((w) => String(w).trim()).filter((w) => w.length > 1).slice(0, 5);

const buildWhereDocument = (keywords = '') => {
  const clauses = toWords(keywords).map((word) => {
    const variants = caseVariants(word);
    return variants.length === 1 ? { $contains: variants[0] } : { $or: variants.map((v) => ({ $contains: v })) };
  });
  if (!clauses.length) return undefined;
  return clauses.length === 1 ? clauses[0] : { $and: clauses };
};

const POOL_SIZE = 300;

const searchJobs = async (texts, limit = 20, filters = {}) => {
  const queryTexts = (Array.isArray(texts) ? texts : [texts]).filter(Boolean);
  const collection = await getCollection();
  const total = await collection.count();
  if (!total || !queryTexts.length) return [];

  const where = buildWhere(filters);
  const whereDocument = buildWhereDocument(filters.keywords);
  // A date sort works on a pool of the closest matches, so look further
  // than `limit` before cutting down
  const { sort, minScore } = filters;
  const pool = sort || minScore ? Math.max(limit, POOL_SIZE) : limit;
  const result = await collection.query({
    queryTexts,
    nResults: Math.min(pool, total),
    ...(where && { where }),
    ...(whereDocument && { whereDocument }),
    include: ['metadatas', 'documents', 'distances']
  });

  const best = new Map();
  result.ids.forEach((ids, q) => ids.forEach((id, i) => {
    const distance = result.distances[q][i];
    const score = Math.round(Math.max(0, 1 - distance) * 100);
    if (best.has(id) && best.get(id).distance <= distance) return;
    const document = result.documents[q][i] || '';
    best.set(id, {
      id,
      ...result.metadatas[q][i],
      // Drop the header lines repeated from the metadata, leaving the description
      description: document.split('\n\n').slice(1).join('\n\n'),
      score,
      distance: Math.round(distance * 1000) / 1000
    });
  }));
  // `exclude` words drop a job only when they are in its title, field or
  // department ("not sales" shouldn't drop a job that mentions "sales" once)
  const excluded = toWords(filters.exclude).map((w) => w.toLowerCase());
  const jobs = [...best.values()]
    .filter((job) => !minScore || job.score >= minScore)
    .filter((job) => {
      const heading = `${job.title} ${job.field} ${job.category}`.toLowerCase();
      return !excluded.some((word) => heading.includes(word));
    });
  // Closest first (smallest cosine distance), or by posting date. Jobs with no
  // date always go last, whichever direction.
  const byDate = (direction) => (a, b) => {
    if (!a.published_at || !b.published_at) return (a.published_at ? 0 : 1) - (b.published_at ? 0 : 1);
    return direction * String(a.published_at).localeCompare(String(b.published_at)) || a.distance - b.distance;
  };
  jobs.sort(sort === 'newest' ? byDate(-1) : sort === 'oldest' ? byDate(1) : (a, b) => a.distance - b.distance);
  return jobs.slice(0, limit);
};

// What can be filtered on, with how many jobs each choice has:
// { fields: [{ name, count }], states: [{ code, count }], workplaces: [{ name, count }] }
const jobFacets = async () => {
  const { metadatas } = await (await getCollection()).get({ include: ['metadatas'] });
  const fields = new Map();
  const states = new Map();
  const workplaces = new Map();
  const bump = (map, key) => key && map.set(key, (map.get(key) || 0) + 1);
  for (const meta of metadatas) {
    bump(fields, meta.field);
    bump(workplaces, meta.workplace);
    Object.keys(meta).filter((key) => key.startsWith('st_') && meta[key]).forEach((key) => bump(states, key.slice(3)));
  }
  const sorted = (map, label) => [...map.entries()].map(([name, count]) => ({ [label]: name, count }))
    .sort((a, b) => b.count - a.count || String(a[label]).localeCompare(String(b[label])));
  return {
    fields: sorted(fields, 'name'),
    states: sorted(states, 'code').sort((a, b) => a.code.localeCompare(b.code)),
    workplaces: sorted(workplaces, 'name')
  };
};

module.exports = { upsertJobs, removeJobsExcept, countJobs, lastFetchedAt, searchJobs, jobFacets, getCollection, embeddingFunction };
