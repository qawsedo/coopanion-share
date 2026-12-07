const { existsSync, mkdirSync, readdirSync, renameSync, rmSync, rmdirSync } = require('node:fs');
const { join } = require('node:path');
const { isLocalSnapshotRoot } = require('./offline-snapshot.cjs');

function replaceRestoredEntries({ dataDir, restoredDir, backupDir, rename = renameSync }) {
  mkdirSync(backupDir);
  const backups = [];
  const installed = [];
  try {
    const entries = new Set([...readdirSync(dataDir), ...readdirSync(restoredDir)]);
    for (const name of entries) {
      if (isLocalSnapshotRoot(name)) continue;
      const source = join(restoredDir, name);
      const target = join(dataDir, name);
      const previous = join(backupDir, name);
      if (existsSync(target)) {
        rename(target, previous);
        backups.push({ target, previous });
      }
      if (existsSync(source)) {
        rename(source, target);
        installed.push(target);
      }
    }
  } catch (error) {
    for (const target of installed.reverse()) rmSync(target, { recursive: true, force: true });
    for (const { target, previous } of backups.reverse()) {
      if (existsSync(previous)) rename(previous, target);
    }
    if (readdirSync(backupDir).length === 0) rmdirSync(backupDir);
    throw error;
  }
}

module.exports = { replaceRestoredEntries };
