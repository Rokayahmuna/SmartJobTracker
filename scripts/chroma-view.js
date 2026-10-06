// Prints what is stored in ChromaDB, grouped by user.
//   npm run chroma:view                 every user's resume chunks
//   npm run chroma:view -- --user 5     one user only
//   npm run chroma:view -- --full       full chunk text instead of a preview
const { ChromaClient } = require('chromadb');

const args = process.argv.slice(2);
const userArg = args.indexOf('--user');
const userId = userArg !== -1 ? Number(args[userArg + 1]) : null;
const full = args.includes('--full');
const PREVIEW_CHARS = 90;

const client = new ChromaClient({
  host: process.env.CHROMA_HOST || 'localhost',
  port: Number(process.env.CHROMA_PORT) || 8000
});

(async () => {
  try {
    await client.heartbeat();
  } catch (err) {
    console.error('ChromaDB is not running. Start it with: npm run chroma');
    process.exit(1);
  }

  const collections = await client.listCollections();
  if (!collections.length) {
    console.log('ChromaDB is running but has no collections yet. Save a profile with a PDF resume first.');
    return;
  }

  for (const collection of collections) {
    const result = await collection.get({
      where: userId !== null ? { user_id: userId } : undefined,
      include: ['documents', 'metadatas']
    });
    console.log(`\n=== Collection "${collection.name}": ${await collection.count()} chunk(s) total ===`);

    const byUser = new Map();
    result.ids.forEach((id, i) => {
      const metadata = result.metadatas[i] || {};
      const key = metadata.user_id ?? '(no user)';
      if (!byUser.has(key)) byUser.set(key, []);
      byUser.get(key).push({ id, metadata, text: result.documents[i] || '' });
    });

    if (!byUser.size) {
      console.log(userId !== null ? `No chunks for user ${userId}.` : 'Empty.');
      continue;
    }

    for (const [user, chunks] of [...byUser].sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }))) {
      console.log(`\n--- User ${user}: ${chunks.length} chunk(s) ---`);
      for (const { id, metadata, text } of chunks) {
        const source = metadata.source_table
          ? ` -> SQLite ${metadata.source_table}${metadata.source_id !== undefined ? ` #${metadata.source_id}` : ''}`
          : '';
        const oneLine = text.replace(/\s+/g, ' ');
        const shown = full ? `\n    ${text.replace(/\n/g, '\n    ')}`
          : ` ${oneLine.length > PREVIEW_CHARS ? `${oneLine.slice(0, PREVIEW_CHARS)}...` : oneLine}`;
        console.log(`  [${metadata.section}] ${id}${source}\n   ${shown}`);
      }
    }
  }
})().catch((err) => {
  console.error('Could not read ChromaDB:', err.message);
  process.exit(1);
});
