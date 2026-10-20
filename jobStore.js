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
const jobMetadata = (job) => Object.fromEntries(
  ['title', 'company', 'location', 'level', 'category', 'url', 'published_at', 'fetched_at', 'source']
    .map((key) => [key, job[key] || ''])
);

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
const searchJobs = async (texts, limit = 20) => {
  const queryTexts = (Array.isArray(texts) ? texts : [texts]).filter(Boolean);
  const collection = await getCollection();
  const total = await collection.count();
  if (!total || !queryTexts.length) return [];

  const result = await collection.query({
    queryTexts,
    nResults: Math.min(limit, total),
    include: ['metadatas', 'documents', 'distances']
  });

  const best = new Map();
  result.ids.forEach((ids, q) => ids.forEach((id, i) => {
    const score = Math.round(Math.max(0, 1 - result.distances[q][i]) * 100);
    if (best.has(id) && best.get(id).score >= score) return;
    const document = result.documents[q][i] || '';
    best.set(id, {
      id,
      ...result.metadatas[q][i],
      // Drop the header lines repeated from the metadata, leaving the description
      description: document.split('\n\n').slice(1).join('\n\n'),
      score
    });
  }));
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
};

module.exports = { upsertJobs, removeJobsExcept, countJobs, lastFetchedAt, searchJobs };
