const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync, gunzipSync } = require('node:zlib');
const { test } = require('node:test');

let api;
try { api = require('../app/sync/offline-snapshot.cjs'); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }

function fixture(t) {
  assert.ok(api, 'offline snapshot implementation is missing');
  const scratch = path.join(__dirname, '..', 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, 'snapshot-case-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'source');
  const archiveFile = path.join(root, 'snapshot.coo.gz');
  const targetDir = path.join(root, 'restored');
  const put = (name, value) => {
    const file = path.join(sourceDir, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
  };
  put('home/companion/deployment.json', JSON.stringify({ bot: 'fixture-bot' }));
  put('home/companion/config.json', JSON.stringify({ worlds: { 'fixture-world': { enabled: true } } }));
  put('home/companion/workspace/PARTNER.md', 'fixture partner memory');
  put('home/companion/workspace/blobs/attachment.bin', Buffer.from([0, 255, 10, 81]));
  put('home/companion/data/session-main.jsonl', '{"fixture":"conversation"}\n');
  put('home/companion/data/fixture-world/records.json', '{"counter":7}');
  put('home/companion/data/figures/fixture/figure.json', '{"id":"fixture"}');
  put('home/providers/fixture/config.json', '{"model":"fixture-model"}');
  put('home/providers/fixture/.env', 'FIXTURE_KEY=fixture-secret-value');
  put('extensions/package.json', '{"dependencies":{"fixture-extension":"1.0.0"}}');
  fs.mkdirSync(path.join(sourceDir, 'home/companion/workspace/empty'), { recursive: true });
  const exportFile = () => api.writeOfflineSnapshot({ sourceDir, archiveFile, stopped: true });
  const forge = change => {
    exportFile();
    const manifest = JSON.parse(gunzipSync(fs.readFileSync(archiveFile)));
    change(manifest);
    fs.writeFileSync(archiveFile, gzipSync(JSON.stringify(manifest)));
  };
  return { root, sourceDir, archiveFile, targetDir, put, exportFile, forge };
}

test('export and isolated restore retain all included file bytes and empty directories', t => {
  const f = fixture(t);
  const report = f.exportFile();
  assert.ok(report.fileCount > 0);
  api.restoreOfflineSnapshot(f);
  for (const entry of api.readSnapshot(f.archiveFile).entries) {
    const restored = path.join(f.targetDir, ...entry.path.split('/'));
    if (entry.kind === 'directory') assert.equal(fs.statSync(restored).isDirectory(), true);
    else assert.deepEqual(fs.readFileSync(restored), fs.readFileSync(path.join(f.sourceDir, ...entry.path.split('/'))));
  }
});

test('snapshot report separates known Coopanion data from unclassified files', t => {
  const f = fixture(t);
  f.put('operator-notes.txt', 'fixture-only');
  const report = f.exportFile();
  assert.ok(report.coverage.some(item => item.category === 'memory' && item.fileCount > 0));
  assert.ok(report.coverage.some(item => item.category === 'configuration' && item.fileCount > 0));
  assert.ok(report.coverage.some(item => item.category === 'unclassified' && item.fileCount === 1));
  assert.equal(report.complete, false);
});

test('snapshot report marks extension installation data as requiring reinstallation', t => {
  const f = fixture(t);
  const report = f.exportFile();
  const extensions = report.coverage.find(item => item.category === 'extensions');
  assert.equal(extensions.recovery, 'reinstall-required');
  assert.equal(report.complete, false);
});

test('version-1 archives remain restorable but report unavailable inventory', t => {
  const f = fixture(t);
  f.forge(manifest => {
    manifest.version = 1;
    delete manifest.inventoryVersion;
    for (const entry of manifest.entries) { delete entry.category; delete entry.recovery; }
  });
  const cli = path.join(__dirname, '..', 'app/sync-snapshot.cjs');
  const report = JSON.parse(execFileSync(process.execPath, [cli, 'verify', '--archive', f.archiveFile], { encoding: 'utf8' }));
  assert.equal(report.inventoryAvailable, false);
  assert.equal(report.complete, false);
  assert.ok(report.coverage.some(item => item.category === 'unclassified' && item.recovery === 'unverified'));
  api.restoreOfflineSnapshot(f);
  assert.equal(fs.readFileSync(path.join(f.targetDir, 'home/companion/workspace/PARTNER.md'), 'utf8'), 'fixture partner memory');
});

test('snapshot inventory classifies deployment files and extension-owned data', t => {
  const f = fixture(t);
  f.put('home/companion/avatar.png', Buffer.from([137, 80, 78, 71]));
  f.put('home/companion/theme.json', '{}');
  f.put('home/companion/data/.restart-request', '{}');
  f.put('home/logs/core.log', 'fixture log');
  const report = f.exportFile();
  const categories = new Map(report.coverage.map(item => [item.category, item]));
  assert.equal(report.version, api.SNAPSHOT_VERSION);
  assert.ok(categories.has('memory'));
  assert.ok(categories.has('deployment-data'));
  assert.ok(categories.has('configuration'));
  assert.ok(categories.has('extensions'));
  assert.ok(categories.has('extension-data'));
  assert.ok(categories.has('appearance'));
  assert.ok(categories.has('logs'));
  assert.ok(categories.has('runtime'));
  const manifest = api.readSnapshot(f.archiveFile);
  const categoryFor = relative => manifest.entries.find(entry => entry.path === relative)?.category;
  assert.equal(categoryFor('home/companion/workspace/PARTNER.md'), 'memory');
  assert.equal(categoryFor('home/companion/data/session-main.jsonl'), 'deployment-data');
  assert.equal(categoryFor('home/companion/data/fixture-world/records.json'), 'extension-data');
  assert.equal(categoryFor('extensions/package.json'), 'extensions');
  assert.equal(categoryFor('home/companion/avatar.png'), 'appearance');
  assert.equal(categoryFor('home/companion/data/.restart-request'), 'runtime');
  assert.equal(categoryFor('home/logs/core.log'), 'logs');
});

test('snapshot inventory follows in-root Memory and runtime paths from deployment config', t => {
  const f = fixture(t);
  f.put('home/companion/config.json', JSON.stringify({ paths: { memory: 'state/memories', data: 'state/runtime' } }));
  f.put('home/companion/state/memories/PARTNER.md', 'relocated memory');
  f.put('home/companion/state/runtime/session-main.jsonl', '{}\n');
  f.exportFile();
  const manifest = api.readSnapshot(f.archiveFile);
  const categoryFor = relative => manifest.entries.find(entry => entry.path === relative)?.category;
  assert.equal(categoryFor('home/companion/state/memories/PARTNER.md'), 'memory');
  assert.equal(categoryFor('home/companion/state/runtime/session-main.jsonl'), 'deployment-data');
  assert.equal(categoryFor('home/companion/workspace/PARTNER.md'), 'unclassified');
});

test('snapshot is complete when every included category has a byte-copy recovery path', t => {
  const f = fixture(t);
  const sourceDir = path.join(f.root, 'minimal-source');
  const archiveFile = path.join(f.root, 'minimal-snapshot.coo.gz');
  const put = (relative, value) => {
    const target = path.join(sourceDir, ...relative.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
  };
  put('home/companion/deployment.json', '{}');
  put('home/companion/config.json', '{}');
  put('home/companion/workspace/PARTNER.md', 'fixture memory');
  put('home/companion/data/session-main.jsonl', '{}\n');
  const report = api.writeOfflineSnapshot({ sourceDir, archiveFile, stopped: true });
  assert.equal(report.complete, true, JSON.stringify(report.coverage));
  assert.equal(report.coverage.some(item => ['unclassified', 'extensions', 'extension-data'].includes(item.category)), false);
});

test('invalid inventory metadata is rejected before restore staging begins', t => {
  const mutations = [
    entry => { entry.category = 'unknown-category'; },
    entry => { entry.recovery = 'unknown-recovery'; },
    entry => { entry.category = entry.category === 'memory' ? 'configuration' : 'memory'; },
  ];
  for (const mutate of mutations) {
    const f = fixture(t);
    f.forge(manifest => mutate(manifest.entries.find(entry => entry.kind === 'file')));
    assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_invalid_inventory' });
    assert.equal(fs.existsSync(f.targetDir), false);
    assert.equal(fs.readdirSync(f.root).some(name => name.startsWith('.coo-restore-')), false);
  }
});

test('export requires the caller to confirm all data writers are stopped', t => {
  const f = fixture(t);
  assert.throws(() => api.createOfflineSnapshot({ sourceDir: f.sourceDir }), { code: 'snapshot_stop_required' });
});

test('an existing instance lock prevents export and is not deleted', t => {
  const f = fixture(t);
  f.put('home/companion/data/instance.lock', JSON.stringify({ pid: process.pid }));
  assert.throws(f.exportFile, { code: 'snapshot_source_locked' });
  assert.equal(fs.existsSync(path.join(f.sourceDir, 'home/companion/data/instance.lock')), true);
  assert.equal(fs.existsSync(f.archiveFile), false);
});

test('a stale instance lock is excluded from export', t => {
  const f = fixture(t);
  let stalePid = 2_147_483_647;
  while (true) {
    try { process.kill(stalePid, 0); stalePid--; }
    catch (error) { if (error.code === 'ESRCH') break; throw error; }
  }
  const lockPath = 'home/companion/data/instance.lock';
  f.put(lockPath, JSON.stringify({ pid: stalePid }));
  f.exportFile();
  const snapshot = api.readSnapshot(f.archiveFile);
  assert.ok(!snapshot.entries.some(entry => entry.path === lockPath));
  assert.ok(snapshot.excluded.some(entry => entry.path === lockPath && entry.reason === 'stale_instance_lock'));
  assert.equal(fs.existsSync(path.join(f.sourceDir, ...lockPath.split('/'))), true);
});

test('a stale instance lock is skipped while building the restore index', async t => {
  const f = fixture(t);
  let stalePid = 2_147_483_647;
  while (true) {
    try { process.kill(stalePid, 0); stalePid--; }
    catch (error) { if (error.code === 'ESRCH') break; throw error; }
  }
  const lockPath = 'home/companion/data/instance.lock';
  f.put(lockPath, JSON.stringify({ pid: stalePid }));
  const index = await api.createOfflineSnapshotIndex({ sourceDir: f.sourceDir, stopped: true });
  assert.ok(!index.entries.some(entry => entry.path === lockPath));
  assert.equal(fs.existsSync(path.join(f.sourceDir, ...lockPath.split('/'))), true);
});

test('rebuildable caches are excluded without excluding a Memory directory named Cache', t => {
  const f = fixture(t);
  f.put('Cache/disposable.bin', 'cache');
  f.put('extensions/node_modules/fixture/index.js', 'dependency');
  f.put('home/companion/workspace/Cache/notes.md', 'real memory');
  f.exportFile();
  const snapshot = api.readSnapshot(f.archiveFile);
  assert.ok(snapshot.entries.some(entry => entry.path.endsWith('Cache/notes.md')));
  assert.equal(snapshot.entries.find(entry => entry.path.endsWith('Cache/notes.md')).category, 'memory');
  assert.ok(!snapshot.entries.some(entry => entry.path.startsWith('extensions/node_modules')));
  assert.ok(snapshot.excluded.some(entry => entry.path === 'Cache'));
  assert.ok(snapshot.excluded.every(entry => entry.category === 'runtime' && entry.recovery === 'rebuildable'));
});

test('Electron profile data is excluded while Coopanion data remains in the snapshot', t => {
  const f = fixture(t);
  f.put('Local Storage/leveldb/LOCK', 'browser lock');
  f.put('Network/Cookies', 'browser database');
  f.put('blob_storage/1/1', 'browser blob');
  f.put('pet-window/Partitions/settings/LOCK', 'window lock');
  f.put('Local State', '{}');
  f.put('home/companion/workspace/PARTNER.md', 'fixture memory');
  f.exportFile();

  const snapshot = api.readSnapshot(f.archiveFile);
  const paths = new Set(snapshot.entries.map(entry => entry.path));
  assert.ok(![...paths].some(value => /^(?:local storage|network|blob_storage|pet-window)(?:\/|$)/iu.test(value)));
  assert.ok(!paths.has('Local State'));
  assert.ok(paths.has('home/companion/workspace/PARTNER.md'));
  assert.ok(snapshot.excluded.some(entry => entry.path === 'Network' && entry.category === 'runtime'));
});

test('local extension dependencies are reported as requiring source recovery', t => {
  const f = fixture(t);
  f.put('extensions/package.json', '{"dependencies":{"fixture-extension":"link:../fixture-source"}}');
  const report = f.exportFile();
  assert.ok(report.limitations.includes('local_extension_sources_not_archived'));
});

test('absolute or escaping deployment data paths prevent a portable export', t => {
  for (const paths of [{ memory: 'C:/fixture-external' }, { data: '../../../outside' }]) {
    const f = fixture(t);
    f.put('home/companion/config.json', JSON.stringify({ paths }));
    assert.throws(f.exportFile, { code: 'snapshot_external_path' });
  }
});

test('directory symlinks cannot include files outside the selected source', t => {
  const f = fixture(t);
  const outside = path.join(f.root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret'), 'outside');
  fs.symlinkSync(outside, path.join(f.sourceDir, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(f.exportFile, { code: 'snapshot_symlink' });
});

test('writing an archive inside the source or over an existing file is refused', t => {
  const f = fixture(t);
  assert.throws(() => api.writeOfflineSnapshot({ sourceDir: f.sourceDir, archiveFile: path.join(f.sourceDir, 'backup.gz'), stopped: true }), { code: 'snapshot_archive_in_source' });
  fs.writeFileSync(f.archiveFile, 'keep this archive');
  assert.throws(f.exportFile, { code: 'EEXIST' });
  assert.equal(fs.readFileSync(f.archiveFile, 'utf8'), 'keep this archive');
});

test('a file larger than the configured limit is rejected before archive creation', t => {
  const f = fixture(t);
  const limits = { ...api.SNAPSHOT_LIMITS, maxFileBytes: 8 };
  assert.throws(() => api.createOfflineSnapshot({ sourceDir: f.sourceDir, stopped: true, limits }), { code: 'snapshot_limit_exceeded' });
});

test('restore indexes hash local files when their aggregate exceeds archive limits', async t => {
  const f = fixture(t);
  const directory = path.join(f.sourceDir, 'large-local');
  fs.mkdirSync(directory, { recursive: true });
  const { maxFileBytes, maxTotalBytes } = api.SNAPSHOT_LIMITS;
  let totalBytes = 0;
  for (let index = 0; totalBytes <= maxTotalBytes; index++) {
    const file = path.join(directory, `part-${index}.bin`);
    const descriptor = fs.openSync(file, 'w');
    try { fs.ftruncateSync(descriptor, maxFileBytes); }
    finally { fs.closeSync(descriptor); }
    totalBytes += maxFileBytes;
  }

  const snapshot = await api.createOfflineSnapshotIndex({ sourceDir: f.sourceDir, stopped: true });
  const largeFiles = snapshot.entries.filter(entry => entry.kind === 'file' && entry.path.startsWith('large-local/'));
  assert.equal(largeFiles.length, totalBytes / maxFileBytes);
  assert.ok(largeFiles.reduce((total, entry) => total + entry.bytes, 0) > maxTotalBytes);
  assert.ok(largeFiles.every(entry => /^[a-f0-9]{64}$/u.test(entry.sha256)));
});

test('modified file contents cannot pass archive integrity verification', t => {
  const f = fixture(t);
  f.forge(manifest => { manifest.entries.find(entry => entry.kind === 'file').content = Buffer.from('tampered').toString('base64'); });
  assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_integrity_failed' });
  assert.equal(fs.existsSync(f.targetDir), false);
});

test('unknown archive versions are rejected', t => {
  const f = fixture(t);
  f.forge(manifest => { manifest.version = api.SNAPSHOT_VERSION + 1; });
  assert.throws(() => api.readSnapshot(f.archiveFile), { code: 'snapshot_unsupported_version' });
});

test('archive paths cannot escape the restore directory or use Windows aliases', t => {
  for (const badPath of ['../escape', '/absolute', 'C:/absolute', 'dir\\escape', 'file:stream', 'dir/CON', 'dir/name.']) {
    const f = fixture(t);
    f.forge(manifest => { manifest.entries.find(entry => entry.kind === 'file').path = badPath; });
    assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_invalid_path' });
    assert.equal(fs.existsSync(f.targetDir), false);
    assert.equal(fs.existsSync(path.join(f.root, 'escape')), false);
  }
});

test('duplicate portable paths and file-directory collisions are rejected', t => {
  for (const mutate of [
    manifest => { const entry = manifest.entries.find(item => item.kind === 'file'); manifest.entries.push({ ...entry, path: entry.path.toUpperCase() }); },
    manifest => { manifest.entries.push({ path: 'home/companion/config.json/child', kind: 'directory' }); },
  ]) {
    const f = fixture(t);
    f.forge(mutate);
    assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_path_conflict' });
    assert.equal(fs.existsSync(f.targetDir), false);
  }
});

test('restore never overwrites an existing destination', t => {
  const f = fixture(t);
  f.exportFile();
  fs.mkdirSync(f.targetDir);
  fs.writeFileSync(path.join(f.targetDir, 'keep'), 'existing data');
  assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_target_exists' });
  assert.equal(fs.readFileSync(path.join(f.targetDir, 'keep'), 'utf8'), 'existing data');
});

test('malformed compressed data and noncanonical base64 do not start a restore', t => {
  const f = fixture(t);
  fs.writeFileSync(f.archiveFile, 'not a gzip archive');
  assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_invalid_archive' });
  fs.unlinkSync(f.archiveFile);
  f.forge(manifest => { manifest.entries.find(entry => entry.kind === 'file').content += '!'; });
  assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_integrity_failed' });
  assert.equal(fs.existsSync(f.targetDir), false);
});

test('filesystem links cannot be requested by an archive entry', t => {
  const f = fixture(t);
  f.forge(manifest => { manifest.entries.find(entry => entry.kind === 'file').kind = 'symlink'; });
  assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_invalid_manifest' });
});

test('an archived deployment with an external path is rejected before publication', t => {
  const f = fixture(t);
  f.forge(manifest => {
    const entry = manifest.entries.find(item => item.path === 'home/companion/config.json');
    const content = Buffer.from(JSON.stringify({ paths: { memory: 'C:/external-memory' } }));
    entry.content = content.toString('base64');
    entry.bytes = content.length;
    entry.sha256 = createHash('sha256').update(content).digest('hex');
  });
  assert.throws(() => api.restoreOfflineSnapshot(f), { code: 'snapshot_external_path' });
  assert.equal(fs.existsSync(f.targetDir), false);
});

test('Memory Git history survives a snapshot round trip', t => {
  const f = fixture(t);
  const memory = path.join(f.sourceDir, 'home/companion/workspace');
  const git = (...args) => execFileSync('git', ['-C', memory, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '--quiet');
  git('add', 'PARTNER.md');
  git('-c', 'user.name=fixture-author', '-c', 'user.email=fixture@invalid', 'commit', '--quiet', '-m', 'fixture memory');
  const expected = git('rev-parse', 'HEAD').trim();
  f.exportFile();
  api.restoreOfflineSnapshot(f);
  const actual = execFileSync('git', ['-C', path.join(f.targetDir, 'home/companion/workspace'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.equal(actual, expected);
});

test('the CLI exports verifies and restores without printing secret contents', t => {
  const f = fixture(t);
  const cli = path.join(__dirname, '..', 'app/sync-snapshot.cjs');
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  const exported = run('export', '--source', f.sourceDir, '--archive', f.archiveFile, '--stopped');
  assert.equal(exported.includes('fixture-secret-value'), false);
  assert.ok(JSON.parse(exported).fileCount > 0);
  assert.ok(JSON.parse(run('verify', '--archive', f.archiveFile)).fileCount > 0);
  assert.ok(JSON.parse(run('restore', '--archive', f.archiveFile, '--target', f.targetDir)).fileCount > 0);
  assert.equal(fs.readFileSync(path.join(f.targetDir, 'home/providers/fixture/.env'), 'utf8'), 'FIXTURE_KEY=fixture-secret-value');
});

test('a binary attachment below the file limit survives validation and restoration', t => {
  const f = fixture(t);
  f.put('home/companion/workspace/blobs/large.bin', Buffer.alloc(384 * 1024, 173));
  f.exportFile();
  api.restoreOfflineSnapshot(f);
  assert.deepEqual(fs.readFileSync(path.join(f.targetDir, 'home/companion/workspace/blobs/large.bin')), Buffer.alloc(384 * 1024, 173));
});

test('the aggregate byte limit is enforced before archive creation', t => {
  const f = fixture(t);
  assert.throws(() => api.createOfflineSnapshot({ sourceDir: f.sourceDir, stopped: true,
    limits: { ...api.SNAPSHOT_LIMITS, maxTotalBytes: 1 } }), { code: 'snapshot_limit_exceeded' });
  assert.equal(fs.existsSync(f.archiveFile), false);
});

test('deployment paths cannot point into an excluded cache', t => {
  const f = fixture(t);
  f.put('tmp/fixture/records.json', '{"fixture":true}');
  f.put('home/companion/config.json', '{"paths":{"data":"../../tmp/fixture"}}');
  assert.throws(f.exportFile, { code: 'snapshot_external_path' });
});

test('external Git directory pointers cannot produce an incomplete Memory backup', t => {
  const f = fixture(t);
  f.put('home/companion/workspace/.git', 'gitdir: C:/fixture-external-git\n');
  assert.throws(f.exportFile, { code: 'snapshot_external_path' });
});

test('Windows casing aliases cannot bypass deployment path validation', t => {
  const f = fixture(t);
  f.forge(manifest => {
    const config = manifest.entries.find(item => item.path === 'home/companion/config.json');
    config.path = 'HOME/COMPANION/CONFIG.JSON';
    const content = Buffer.from('{"paths":{"memory":"C:/fixture-external"}}');
    Object.assign(config, { content: content.toString('base64'), bytes: content.length,
      sha256: createHash('sha256').update(content).digest('hex') });
    manifest.entries.find(item => item.path === 'home/companion/deployment.json').path = 'home/companion/DEPLOYMENT.JSON';
  });
  assert.throws(() => api.readSnapshot(f.archiveFile), { code: 'snapshot_external_path' });
});
