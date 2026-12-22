// Exercise the shipped startup path with synthetic bytes and browser APIs.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function check(ok, msg) { if (!ok) throw new Error(msg); }
async function rejects(fn, pattern) {
  try { await fn(); } catch (err) {
    if (pattern.test(err.message)) return;
    throw err;
  }
  throw new Error('Expected failure: ' + pattern);
}

const nodes = {};
const app = {
  window: { location: { hostname: 'localhost', hash: '' }, addEventListener() {} },
  document: { getElementById: key => nodes[key] ??= { style: {} } },
  navigator: {}, PortfolioCosts: { normalizeSettings: () => ({}) },
  AbortController, setTimeout() {}, clearTimeout() {},
  console: { log() {}, warn() {}, error() {} }
};
runInNewContext(source, app);

const stream = chunks => async () => ({
  ok: true,
  headers: { get: () => null },
  body: { getReader: () => ({ async read() {
    return chunks.length ? { value: chunks.shift(), done: false } : { done: true };
  } }) }
});
const progress = [];
app.fetch = stream(Array.from({ length: 1000 }, (_, i) => Uint8Array.of(i % 256)));
const buffer = await app.fetchWithProgress('fixture', n => progress.push(n), { expectedSize: 1000 });
check(new Uint8Array(buffer).every((n, i) => n === i % 256) && buffer.byteLength === 1000, 'Wrong byte order');
check(progress.at(-1) === 100 && progress.length <= 101, 'Too many progress updates');
for (const size of [2, 4]) {
  app.fetch = stream([Uint8Array.of(1, 2, 3)]);
  await rejects(() => app.fetchWithProgress('fixture', () => {}, { expectedSize: size }), /boyutu/);
}
app.fetch = async () => ({ ok: true, arrayBuffer: async () => Uint8Array.of(1).buffer });
const manifest = { snapshot: { filename:'fixture', size_bytes: 1, sha256:'a'.repeat(64) } };
app.sha256Hex = async () => 'b'.repeat(64);
await rejects(() => app.downloadSnapshot(manifest, () => {}), /SHA-256/);

let closes = 0;
app.openIDB = async () => ({
  close() { closes++; },
  transaction() {
    const tx = { error: new Error('quota'), objectStore: () => ({
      get() { Promise.resolve().then(() => tx.onabort()); return {}; },
      put() { Promise.resolve().then(() => tx.onabort()); return { result: 1 }; }
    }) };
    return tx;
  }
});
check(await app.getCachedSnapshot() === null, 'Failed cache read should allow network startup');
await rejects(() => app.setCachedSnapshot({}), /quota/);
check(closes === 2, 'Close IndexedDB after aborted transactions');

// Leave startup and SQL validation intact. Stub the UI after it selects its database.
for (const name of ['refreshReturnCostUi', 'loadSnapshotPrices', 'populateSectorDropdown',
  'setupBrowseFilters', 'setupNavigation', 'renderPage', 'startLivePriceRefresh']) app[name] = () => {};
app.queryAll = () => [];
const previous = { sha256: 'old', db_blob: Uint8Array.of(1), manifest: { snapshot_version: 'old' } };
const current = { ...previous, sha256: manifest.snapshot.sha256, manifest };
async function launch(cached, live, download, failWrite = false) {
  const events = [];
  app.window.feedManifest = undefined;
  nodes['splash-retry-btn'] = { style: {} };
  app.fetchSnapshotManifest = async () => live;
  app.getCachedSnapshot = async () => cached;
  app.downloadSnapshot = async () => {
    events.push('fetch');
    if (download === null) throw new Error('offline');
    return Uint8Array.of(download);
  };
  app.setCachedSnapshot = async data => {
    events.push('write:' + data.db_blob[0]);
    if (failWrite) throw new Error('quota');
  };
  app.initSqlJs = async () => ({ Database: class {
    constructor(bytes) { this.value = bytes[0]; }
    create_function() {}
    exec(sql) {
      check(sql.includes('open_positions'), 'Missing schema check');
      events.push('open:' + this.value);
      if (!this.value) throw new Error('bad schema');
    }
    close() { events.push('close'); }
  } });
  await app.initApp();
  if (download !== 0 || cached) check(!nodes['splash-retry-btn'].style.display, 'Unexpected launch failure');
  return events.join(',');
}
check(await launch(current, manifest, 2) === 'open:1', 'Redundant download on warm launch');
check(await launch(null, manifest, 2, true) === 'fetch,open:2,write:2' &&
  app.window.feedManifest === manifest, 'Quota failure should not prevent launch');
check(await launch(previous, manifest, 0) === 'fetch,open:0,close,open:1' &&
  app.window.snapshotFallback && app.window.feedManifest === previous.manifest, 'Bad update replaced valid cache');
check(await launch(previous, manifest, null) === 'fetch,open:1' &&
  app.window.feedManifest === previous.manifest, 'Download failure mixed snapshot versions');
check(await launch(previous, null, null) === 'open:1' && app.window.snapshotFallback, 'Offline launch failed');
check(await launch({ ...current, db_blob: Uint8Array.of(0) }, manifest, 2) ===
  'open:0,close,fetch,open:2,write:2' && !app.window.snapshotFallback, 'Corrupt cache recovery failed');
check(await launch(null, manifest, 0) === 'fetch,open:0,close' &&
  nodes['splash-retry-btn'].style.display === 'block' && app.window.feedManifest === undefined,
  'Invalid first download should offer retry without persisting');
console.log('Snapshot startup checks passed.');
