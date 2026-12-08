// Shows the embedding (meaning vector) ChromaDB stores for a job posting, and
// optionally how close a piece of text is to it. Read-only.
//   npm run jobs:embedding                                  a random stored job
//   npm run jobs:embedding -- gh-datadog-8366583            one job, by id
//   npm run jobs:embedding -- gh-datadog-8366583 "lawyer"   ...and compare it to a text
const { getCollection, embeddingFunction, countJobs } = require('../jobStore');

const [jobId, text] = process.argv.slice(2).filter((arg) => arg !== '--full');

const preview = (vector, n = 8) =>
  `[${vector.slice(0, n).map((x) => x.toFixed(4)).join(', ')}, ... ${vector.length - n} more]`;

// The same measure ChromaDB uses to rank jobs (1 = same meaning, 0 = unrelated)
const cosine = (a, b) => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
};

const main = async () => {
  const collection = await getCollection();
  const total = await countJobs();
  if (!total) return console.log('No jobs stored yet. Run: npm run jobs:fetch');

  const options = { include: ['embeddings', 'documents', 'metadatas'] };
  const result = jobId
    ? await collection.get({ ids: [jobId], ...options })
    : await collection.get({ limit: 1, offset: Math.floor(Math.random() * total), ...options });
  if (!result.ids.length) return console.log(`No job with id "${jobId}".`);

  const vector = Array.from(result.embeddings[0]);
  const meta = result.metadatas[0];
  console.log(`\nJob:   ${meta.title} at ${meta.company} (${result.ids[0]})`);
  console.log(`Text that was embedded (start):\n  ${result.documents[0].slice(0, 160).replace(/\n/g, ' | ')}...`);
  console.log(`\nEmbedding: ${vector.length} numbers`);
  console.log(`  ${preview(vector)}`);

  if (text) {
    const [textVector] = await embeddingFunction.generate([text]);
    const similarity = cosine(vector, textVector);
    console.log(`\nYour text: "${text}"`);
    console.log(`  ${preview(textVector)}`);
    console.log(`\nCosine similarity: ${similarity.toFixed(3)}  ->  ${Math.round(Math.max(0, similarity) * 100)}% match`);
  }
  console.log('\nAdd --full to print all the numbers.');
  if (process.argv.includes('--full')) console.log(JSON.stringify(vector.map((x) => Number(x.toFixed(5)))));
};

main().catch((err) => {
  console.error(`Could not read ChromaDB: ${err.message}. Is it running (npm run chroma)?`);
  process.exit(1);
});
