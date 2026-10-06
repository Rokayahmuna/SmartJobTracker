// Starts a local ChromaDB server (no Python or cloud service needed).
// chromadb's own `chroma` CLI only accepts ARM64 on Windows even though it
// installs the x64 binding, so this loads the right binding for any platform.
const os = require('os');
const path = require('path');

const BINDINGS = {
  'darwin-arm64': 'chromadb-js-bindings-darwin-arm64',
  'darwin-x64': 'chromadb-js-bindings-darwin-x64',
  'linux-arm64': 'chromadb-js-bindings-linux-arm64-gnu',
  'linux-x64': 'chromadb-js-bindings-linux-x64-gnu',
  'win32-arm64': 'chromadb-js-bindings-win32-arm64-msvc',
  'win32-x64': 'chromadb-js-bindings-win32-x64-msvc'
};

const target = `${os.platform()}-${os.arch()}`;
if (!BINDINGS[target]) {
  console.error(`ChromaDB has no local server build for ${target}.`);
  process.exit(1);
}

const dataPath = process.env.CHROMA_PATH || path.join(__dirname, '..', 'chroma-data');
const port = process.env.CHROMA_PORT || '8000';

process.on('SIGINT', () => process.exit(0));
require(BINDINGS[target]).cli(['chroma', 'run', '--path', dataPath, '--port', port]);
