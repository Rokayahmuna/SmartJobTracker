// ChromaDB side of the resume data: embeddings of resume content for semantic
// search. Runs against a local Chroma server (`npm run chroma`), and embeddings
// are computed locally with all-MiniLM-L6-v2, so no cloud service is involved.
//
// Each resume is split into chunks (summary, one per job, one per school,
// skills, other sections). Every chunk's metadata records the user_id plus the
// SQLite table and row id it came from, so search results link back to SQLite.
const { ChromaClient } = require('chromadb');
const { DefaultEmbeddingFunction } = require('@chroma-core/default-embed');

const COLLECTION_NAME = 'resume_chunks';
const MAX_CHUNK_CHARS = 1000;

const client = new ChromaClient({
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

const isAvailable = async () => {
  try {
    await client.heartbeat();
    return true;
  } catch (err) {
    return false;
  }
};

// Splits long text on line breaks into pieces of at most MAX_CHUNK_CHARS
const splitText = (text) => {
  const pieces = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (current && current.length + line.length + 1 > MAX_CHUNK_CHARS) {
      pieces.push(current);
      current = '';
    }
    current = current ? `${current}\n${line}` : line;
  }
  if (current.trim()) pieces.push(current);
  return pieces;
};

const dateRange = (start, end, isCurrent) => {
  const to = isCurrent ? 'Present' : end;
  return [start, to].filter(Boolean).join(' – ');
};

const joinParts = (parts, separator = ', ') => parts.filter(Boolean).join(separator);

// Builds the chunks to embed from the saved resume data (rows have SQLite ids)
const buildChunks = (userId, saved, sections, resumeText) => {
  const chunks = [];
  const add = (key, section, document, source = {}) => {
    if (document && document.trim()) chunks.push({ id: `user-${userId}-${key}`, section, document: document.trim(), source });
  };

  add('summary', 'summary', saved.candidate.summary, { table: 'candidates', id: userId });

  for (const job of saved.experience) {
    const heading = joinParts([joinParts([job.job_title, job.company], ' at '), job.location]);
    const dates = dateRange(job.start_date, job.end_date, job.is_current);
    add(`experience-${job.id}`, 'experience',
      `${heading}${dates ? ` (${dates})` : ''}\n${job.description || ''}`,
      { table: 'work_experience', id: job.id });
  }

  for (const school of saved.education) {
    const degree = joinParts([school.degree, school.field_of_study], ' in ');
    const dates = dateRange(school.start_date, school.end_date, false);
    add(`education-${school.id}`, 'education',
      `${joinParts([degree, school.institution])}${dates ? ` (${dates})` : ''}` +
      `${school.gpa ? `, GPA ${school.gpa}` : ''}\n${school.details || ''}`,
      { table: 'education', id: school.id });
  }

  if (saved.skills.length) {
    add('skills', 'skills', `Skills: ${saved.skills.map((skill) => skill.name).join(', ')}`, { table: 'candidate_skills' });
  }

  // Sections with no SQLite table (projects, certifications, awards...) are embedded as text
  for (const [section, text] of Object.entries(sections)) {
    if (['summary', 'skills', 'education', 'experience'].includes(section)) continue;
    splitText(text).forEach((piece, index) => add(`${section}-${index}`, section, piece));
  }

  // Unrecognized layout: no sections were found, so embed the raw text instead
  if (!Object.keys(sections).length && resumeText) {
    splitText(resumeText).forEach((piece, index) => add(`text-${index}`, 'resume_text', piece));
  }
  return chunks;
};

// Replaces this user's chunks in ChromaDB. Returns how many chunks were stored.
const indexResume = async (userId, saved, sections, resumeText) => {
  const collection = await getCollection();
  await collection.delete({ where: { user_id: userId } });

  const chunks = buildChunks(userId, saved, sections, resumeText);
  if (!chunks.length) return 0;

  await collection.upsert({
    ids: chunks.map((chunk) => chunk.id),
    documents: chunks.map((chunk) => chunk.document),
    // Chroma metadata cannot hold null, so missing source fields are left out
    metadatas: chunks.map((chunk) => ({
      user_id: userId,
      section: chunk.section,
      ...(chunk.source.table && { source_table: chunk.source.table }),
      ...(chunk.source.id !== undefined && { source_id: chunk.source.id })
    }))
  });
  return chunks.length;
};

// Semantic search over one user's resume chunks, best match first.
// score is cosine similarity (1 = same meaning).
const searchResume = async (userId, query, limit = 5) => {
  const collection = await getCollection();
  const result = await collection.query({
    queryTexts: [query],
    nResults: limit,
    where: { user_id: userId }
  });

  const ids = result.ids[0] || [];
  return ids.map((id, i) => {
    const metadata = result.metadatas[0][i] || {};
    return {
      id,
      section: metadata.section,
      text: result.documents[0][i],
      score: Math.round((1 - result.distances[0][i]) * 1000) / 1000,
      source_table: metadata.source_table || null,
      source_id: metadata.source_id ?? null
    };
  });
};

const deleteResume = async (userId) => {
  const collection = await getCollection();
  await collection.delete({ where: { user_id: userId } });
};

module.exports = { isAvailable, indexResume, searchResume, deleteResume };
