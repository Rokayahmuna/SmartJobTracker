// Starts ChromaDB (unless one is already running, or Chroma Cloud is set up
// with CHROMA_API_KEY) and then the app server, so job matches can be searched.
// SQLite needs no server; it is just a file. Ctrl+C stops both.
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CHROMA_URL = `http://${process.env.CHROMA_HOST || 'localhost'}:${process.env.CHROMA_PORT || 8000}/api/v2/heartbeat`;
const CHROMA_WAIT_MS = 30000;

const children = [];

const run = (script) => {
  const child = spawn(process.execPath, [path.join(ROOT, script)], { cwd: ROOT, stdio: 'inherit' });
  children.push(child);
  return child;
};

const stopAll = () => {
  for (const child of children) {
    if (child.exitCode === null) child.kill();
  }
};

const chromaIsUp = async () => {
  try {
    const res = await fetch(CHROMA_URL);
    return res.ok;
  } catch (err) {
    return false;
  }
};

const waitForChroma = async () => {
  const deadline = Date.now() + CHROMA_WAIT_MS;
  while (Date.now() < deadline) {
    if (await chromaIsUp()) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
};

const main = async () => {
  if (process.env.CHROMA_API_KEY) {
    console.log('Using Chroma Cloud.');
  } else if (await chromaIsUp()) {
    console.log('ChromaDB is already running.');
  } else {
    console.log('Starting ChromaDB...');
    const chroma = run('scripts/chroma-server.js');
    chroma.on('exit', (code) => {
      if (code) console.error(`ChromaDB exited with code ${code}; job matching is off.`);
    });
    if (!(await waitForChroma())) {
      console.warn('ChromaDB did not respond in time; starting the server anyway.');
    }
  }

  const server = run('server.js');
  server.on('exit', (code) => {
    stopAll();
    process.exit(code || 0);
  });
};

process.on('SIGINT', () => {
  stopAll();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopAll();
  process.exit(0);
});

main();
