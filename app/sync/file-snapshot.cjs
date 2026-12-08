'use strict';

/** Frozen file captures are published only after source and database validation. */
const { createHash, randomUUID } = require('node:crypto');
const { constants, createReadStream } = require('node:fs');
const { link, lstat, open, realpath, stat, unlink } = require('node:fs/promises');
const { dirname, extname, resolve } = require('node:path');
const { SYNC_V2_LIMITS } = require('./protocol.cjs');
const failure = code => Object.assign(new Error(code), { code });
const identity = info => `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
const sqliteHeader = Buffer.from('SQLite format 3\0');

async function regularPath(file) {
  let current = resolve(file);
  while (true) {
    if ((await lstat(current)).isSymbolicLink()) throw failure('snapshot_symlink');
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

async function digestFile(file) {
  const hash = createHash('sha256'); let bytes = 0;
  for await (const chunk of createReadStream(file)) { hash.update(chunk); bytes += chunk.length; }
  return { sha256: hash.digest('hex'), bytes };
}

async function captureFile({ file, destination, mode = 'auto', writersStopped = false }) {
  file = resolve(file); destination = resolve(destination);
  await regularPath(file); await regularPath(dirname(destination));
  const temporary = `${destination}.${randomUUID()}.partial`;
  const source = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let tempCreated = false, database;
  try {
    const before = await source.stat();
    if (!before.isFile()) throw failure('snapshot_not_file');
    if (before.size > SYNC_V2_LIMITS.maxFileBytes) throw failure('file_too_large');
    const header = Buffer.alloc(16); await source.read(header, 0, header.length, 0);
    const sqlite = header.equals(sqliteHeader);
    const sourceVersion = identity(before);
    if (!sqlite && (mode === 'sqlite' || mode === 'database' || /\.(?:db|sqlite|sqlite3)$/iu.test(extname(file)))) {
      throw failure('unsupported_database');
    }
    if (sqlite) {
      let sqliteModule;
      try { sqliteModule = require('node:sqlite'); } catch { throw failure('snapshot_requires_stop'); }
      if (typeof sqliteModule.backup !== 'function') {
        if (!writersStopped) throw failure('snapshot_requires_stop');
        throw failure('snapshot_runtime_unsupported');
      }
      if (await realpath(file) !== file || identity(await stat(file)) !== sourceVersion) throw failure('source_changed');
      database = new sqliteModule.DatabaseSync(file, { readOnly: true, timeout: 5000 });
      tempCreated = true;
      await sqliteModule.backup(database, temporary);
      const frozen = new sqliteModule.DatabaseSync(temporary, { readOnly: true });
      try {
        if (Object.values(frozen.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw failure('snapshot_invalid_database');
      } finally { frozen.close(); }
      const current = await stat(file);
      if (current.dev !== before.dev || current.ino !== before.ino) throw failure('source_changed');
    } else {
      const output = await open(temporary, 'wx', 0o600); tempCreated = true;
      try {
        const chunk = Buffer.alloc(256 * 1024); let position = 0;
        while (true) {
          const { bytesRead } = await source.read(chunk, 0, chunk.length, position);
          if (!bytesRead) break;
          if (position + bytesRead > SYNC_V2_LIMITS.maxFileBytes) throw failure('file_too_large');
          let written = 0;
          while (written < bytesRead) written += (await output.write(chunk, written, bytesRead - written, position + written)).bytesWritten;
          position += bytesRead;
        }
        await output.sync();
      } finally { await output.close(); }
      if (identity(await source.stat()) !== sourceVersion || identity(await stat(file)) !== sourceVersion) throw failure('source_changed');
    }
    const result = await digestFile(temporary);
    if (result.bytes > SYNC_V2_LIMITS.maxFileBytes) throw failure('file_too_large');
    await regularPath(file); await regularPath(dirname(destination));
    await link(temporary, destination);
    return { ...result, format: sqlite ? 'sqlite' : 'file', sourceVersion };
  } finally {
    database?.close(); await source.close();
    if (tempCreated) await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

module.exports = { captureFile };
