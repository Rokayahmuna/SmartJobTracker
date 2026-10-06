// Keeps the two resume stores in step. SQLite is the source of truth: a sync
// parses profiles.resume_text into the structured tables, then re-embeds the
// result into ChromaDB. If ChromaDB is down the SQLite write still succeeds and
// candidates.vector_indexed_at stays NULL, so indexing is retried later.
const db = require('./database');
const { parseResume } = require('./resumeParser');
const resumeStore = require('./resumeStore');
const vectorStore = require('./vectorStore');

const getSyncSource = (userId) => new Promise((resolve, reject) => {
  db.get(`
    SELECT p.resume_text, p.skills, u.name, u.email
    FROM profiles p JOIN users u ON u.id = p.user_id
    WHERE p.user_id = ?
  `, [userId], (err, row) => (err ? reject(err) : resolve(row)));
});

const doSync = async (userId) => {
  const source = await getSyncSource(userId);
  if (!source) return null;

  const parsed = parseResume(source.resume_text);
  const saved = await resumeStore.saveResumeData(userId, parsed, {
    profileSkills: source.skills,
    fallbackName: source.name,
    fallbackEmail: source.email
  });

  try {
    const chunks = await vectorStore.indexResume(userId, saved, parsed.sections, source.resume_text);
    await resumeStore.markVectorIndexed(userId);
    return { indexed: true, chunks };
  } catch (err) {
    console.warn(`ChromaDB indexing skipped for user ${userId} (will retry): ${err.message}`);
    return { indexed: false, chunks: 0 };
  }
};

// One sync at a time per user, so two quick saves can't interleave their writes
const queues = new Map();
const syncResume = (userId) => {
  const next = (queues.get(userId) || Promise.resolve()).catch(() => {}).then(() => doSync(userId));
  queues.set(userId, next);
  next.catch(() => {}).finally(() => {
    if (queues.get(userId) === next) queues.delete(userId);
  });
  return next;
};

// Syncs every profile whose structured data or embeddings are out of date
const syncPendingResumes = async () => {
  const userIds = await resumeStore.findUsersNeedingSync();
  if (!userIds.length) return;

  if (!(await vectorStore.isAvailable())) {
    console.warn('ChromaDB is not reachable; semantic search is off until it starts (npm run chroma).');
  }
  let indexed = 0;
  for (const userId of userIds) {
    try {
      const result = await syncResume(userId);
      if (result && result.indexed) indexed++;
    } catch (err) {
      console.error(`Resume sync failed for user ${userId}:`, err.message);
    }
  }
  console.log(`Synced resume data for ${userIds.length} profile(s); ${indexed} indexed in ChromaDB.`);
};

// Semantic search that returns each matching chunk with its SQLite row attached.
// Re-indexes first if this user's embeddings are missing (e.g. ChromaDB was down at upload).
const searchResume = async (userId, query, limit) => {
  if (!(await resumeStore.isVectorIndexed(userId))) {
    const result = await syncResume(userId);
    if (!result) return [];
    if (!result.indexed) throw new Error('ChromaDB is unavailable.');
  }

  const hits = await vectorStore.searchResume(userId, query, limit);
  const data = await resumeStore.getResumeData(userId);
  const records = {
    candidates: () => data.candidate,
    work_experience: (id) => data.experience.find((row) => row.id === id),
    education: (id) => data.education.find((row) => row.id === id)
  };

  return hits.map((hit) => ({
    ...hit,
    record: (records[hit.source_table] && records[hit.source_table](hit.source_id)) || null
  }));
};

module.exports = { syncResume, syncPendingResumes, searchResume };
