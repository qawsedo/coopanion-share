import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createBackupManifest, verifyBackupManifest, validPath } from './backup-format.mjs';

const COPY_NAMES = ['sync.sqlite', 'sync.sqlite-wal', 'sync.sqlite-shm', 'objects', 'extensions', 'file-objects'];
const BACKUP_ID = /^[A-Za-z0-9_-]{8,128}$/u;

function collect(root, current = root, files = []) {
  if (!existsSync(current)) return files;
  for (const name of readdirSync(current).sort()) {
    const file = join(current, name);
    const stat = lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error('backup_source_symlink');
    if (stat.isDirectory()) collect(root, file, files);
    else if (stat.isFile()) files.push({ path: relative(root, file).split(sep).join('/'), bytes: readFileSync(file) });
  }
  return files;
}

function fileObjectPaths(database) {
  if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='file_objects'").get()) return [];
  const paths = [];
  for (const object of database.prepare('SELECT * FROM file_objects').all()) {
    const upload = database.prepare('SELECT * FROM file_uploads WHERE upload_id=? AND completed_at IS NOT NULL').get(object.object_id);
    if (!upload) throw new Error('backup_file_object_incomplete');
    const chunks = database.prepare('SELECT * FROM file_upload_chunks WHERE upload_id=? ORDER BY chunk_index').all(object.object_id);
    if (chunks.length !== Math.ceil(object.bytes / upload.chunk_bytes)) throw new Error('backup_file_object_incomplete');
    let bytes = 0;
    for (const [index, chunk] of chunks.entries()) {
      if (chunk.chunk_index !== index || chunk.bytes !== Math.min(upload.chunk_bytes, object.bytes - bytes)
        || !/^file-chunk-[a-f0-9-]+\.bin$/u.test(chunk.object_key)) throw new Error('backup_file_object_incomplete');
      bytes += chunk.bytes; paths.push(`file-objects/${chunk.object_key}`);
    }
    if (bytes !== object.bytes) throw new Error('backup_file_object_incomplete');
  }
  return paths;
}

function verifyFileObjectContents(database, read, key) {
  if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='file_objects'").get()) return;
  for (const object of database.prepare('SELECT * FROM file_objects').iterate()) {
    const upload = database.prepare('SELECT * FROM file_uploads WHERE upload_id=?').get(object.object_id);
    const digest = createHash('sha256');
    for (const chunk of database.prepare('SELECT * FROM file_upload_chunks WHERE upload_id=? ORDER BY chunk_index').iterate(object.object_id)) {
      const encrypted = read(`file-objects/${chunk.object_key}`);
      const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
      decipher.setAAD(Buffer.from(JSON.stringify([upload.account_id, upload.upload_id, chunk.chunk_index, chunk.bytes, chunk.sha256])));
      decipher.setAuthTag(encrypted.subarray(12, 28));
      const bytes = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
      if (bytes.length !== chunk.bytes || createHash('sha256').update(bytes).digest('hex') !== chunk.sha256) throw new Error('backup_file_object_corrupt');
      digest.update(bytes);
    }
    if (digest.digest('hex') !== object.sha256) throw new Error('backup_file_object_corrupt');
  }
}

function selectedFiles(root, names) {
  return names.flatMap(name => {
    const path = join(root, name);
    if (!existsSync(path)) return [];
    const info = lstatSync(path);
    if (info.isSymbolicLink()) throw new Error('backup_source_symlink');
    return info.isDirectory() ? collect(root, path) : [{ path: name, bytes: readFileSync(path) }];
  });
}

export class BackupStore {
  constructor({ dataDir, backupRoot, keyId, encryptionKey, extraSources = {}, restoreTargets = {} }) {
    if (typeof dataDir !== 'string' || typeof backupRoot !== 'string' || typeof keyId !== 'string' || !keyId.trim() || !Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) throw new TypeError('invalid backup store');
    this.dataDir = resolve(dataDir); this.backupRoot = resolve(backupRoot); this.keyId = keyId; this.key = Buffer.from(encryptionKey);
    this.extraSources = Object.fromEntries(Object.entries(extraSources).map(([prefix, directory]) => [prefix, resolve(directory)]));
    this.restoreTargets = Object.fromEntries(Object.entries(restoreTargets).map(([prefix, directory]) => [prefix, resolve(directory)]));
    mkdirSync(this.backupRoot, { recursive: true, mode: 0o700 });
  }

  create({ backupId = `backup-${randomUUID()}`, now = new Date().toISOString() } = {}) {
    if (!BACKUP_ID.test(backupId)) throw new TypeError('invalid backup id');
    if (existsSync(join(this.backupRoot, backupId))) throw new Error('backup_immutable');
    const staging = join(this.backupRoot, `.staging-${randomUUID()}`);
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    try {
      const databaseFile = join(this.dataDir, 'sync.sqlite');
      let databaseBytes = null, objectPaths = [];
      if (existsSync(databaseFile)) {
        if (lstatSync(databaseFile).isSymbolicLink()) throw new Error('backup_source_symlink');
        const snapshotFile = join(staging, '.snapshot.sqlite');
        const source = new DatabaseSync(databaseFile, { readOnly: true, timeout: 5000 });
        try { source.exec(`VACUUM INTO '${snapshotFile.replaceAll("'", "''")}'`); } finally { source.close(); }
        const snapshot = new DatabaseSync(snapshotFile);
        try {
          if (Object.values(snapshot.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw new Error('backup_database_integrity');
          if (snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name='file_uploads'").get()) {
            snapshot.exec('BEGIN IMMEDIATE; DELETE FROM file_upload_chunks WHERE upload_id IN (SELECT upload_id FROM file_uploads WHERE completed_at IS NULL); DELETE FROM file_uploads WHERE completed_at IS NULL; COMMIT;');
          }
          objectPaths = fileObjectPaths(snapshot);
          verifyFileObjectContents(snapshot, path => readFileSync(join(this.dataDir, ...path.split('/'))), this.key);
        } finally { snapshot.close(); }
        databaseBytes = readFileSync(snapshotFile); rmSync(snapshotFile);
      }
      const primary = selectedFiles(this.dataDir, ['objects', 'extensions'])
        .filter(file => !file.path.split('/').some(part => part.startsWith('.')) && !file.path.startsWith('objects/file-chunk-'));
      if (databaseBytes) primary.push({ path: 'sync.sqlite', bytes: databaseBytes });
      for (const path of objectPaths) {
        const target = join(this.dataDir, ...path.split('/'));
        if (!existsSync(target) || !lstatSync(target).isFile() || lstatSync(target).isSymbolicLink()) throw new Error('backup_file_object_missing');
        primary.push({ path, bytes: readFileSync(target) });
      }
      primary.sort((a, b) => a.path.localeCompare(b.path));
      const extra = Object.entries(this.extraSources).flatMap(([prefix, directory]) => collect(directory).map(file => ({ ...file, path: `${prefix}/${file.path}` })));
      const files = [...primary, ...extra].filter(file => validPath(file.path)).map(file => ({ ...file, bytes: this.encrypt(file.bytes) }));
      const manifest = createBackupManifest({ backupId, createdAt: now, keyId: this.keyId, files, encryption: 'aes-256-gcm', formatVersion: 3 });
      for (const file of files) { const target = join(staging, ...file.path.split('/')); mkdirSync(join(target, '..'), { recursive: true, mode: 0o700 }); writeFileSync(target, file.bytes, { flag: 'wx', mode: 0o600 }); }
      writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
      renameSync(staging, join(this.backupRoot, backupId));
      return { backupId, manifest };
    } catch (error) { rmSync(staging, { recursive: true, force: true }); throw error; }
  }

  readManifest(backupId) { const file = join(this.backupRoot, backupId, 'manifest.json'); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null; }

  verify(backupId) {
    if (!BACKUP_ID.test(backupId)) return { valid: false, error: 'invalid_backup_id' };
    const manifest = this.readManifest(backupId);
    if (!manifest) return { valid: false, error: 'backup_not_found' };
    if (!Array.isArray(manifest.files) || manifest.files.some(entry => !entry || !validPath(entry.path))) return { valid: false, error: 'invalid_manifest_path' };
    const files = Object.fromEntries(manifest.files.map(entry => { const file = join(this.backupRoot, backupId, ...entry.path.split('/')); return [entry.path, existsSync(file) ? readFileSync(file) : null]; }));
    const verified = verifyBackupManifest(manifest, files);
    if (!verified.valid || manifest.formatVersion < 3 || !manifest.files.some(entry => entry.path === 'sync.sqlite')) return verified;
    const temporary = join(this.backupRoot, `.verify-${randomUUID()}.sqlite`);
    let database;
    try {
      writeFileSync(temporary, this.readFile(backupId, 'sync.sqlite'), { mode: 0o600, flag: 'wx' });
      database = new DatabaseSync(temporary, { readOnly: true });
      if (Object.values(database.prepare('PRAGMA integrity_check').get())[0] !== 'ok') return { valid: false, error: 'database_integrity' };
      const paths = new Set(manifest.files.map(entry => entry.path));
      for (const path of fileObjectPaths(database)) if (!paths.has(path)) return { valid: false, error: 'file_object_missing' };
      verifyFileObjectContents(database, path => this.readFile(backupId, path), this.key);
      return verified;
    } catch (error) { return { valid: false, error: error.message === 'backup_file_object_incomplete' ? 'file_object_incomplete' : 'database_integrity' }; }
    finally { database?.close(); rmSync(temporary, { force: true }); }

  }

  readStoredFile(backupId, relativePath) {
    if (!BACKUP_ID.test(backupId) || !validPath(relativePath)) throw new TypeError('invalid backup file');
    const manifest = this.readManifest(backupId);
    if (!manifest?.files.some(file => file.path === relativePath)) throw new Error('backup_file_not_found');
    const file = join(this.backupRoot, backupId, ...relativePath.split('/'));
    return readFileSync(file);
  }

  readFile(backupId, relativePath) {
    const manifest = this.readManifest(backupId);
    if (!manifest || manifest.keyId !== this.keyId) throw new Error('backup_key_mismatch');
    const encrypted = this.readStoredFile(backupId, relativePath);
    if (manifest.encryption !== 'aes-256-gcm' || encrypted.length < 28) throw new Error('invalid_encrypted_backup_file');
    const decipher = createDecipheriv('aes-256-gcm', this.key, encrypted.subarray(0, 12));
    decipher.setAAD(Buffer.from(`${manifest.keyId}:${encrypted.length - 28}`));
    decipher.setAuthTag(encrypted.subarray(12, 28));
    return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
  }

  encrypt(bytes) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(`${this.keyId}:${bytes.length}`));
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
  }

  list() {
    return readdirSync(this.backupRoot).filter(name => !name.startsWith('.staging-')).map(backupId => this.readManifest(backupId)).filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  delete(backupId) {
    if (!BACKUP_ID.test(backupId)) throw new TypeError('invalid backup id');
    const directory = join(this.backupRoot, backupId);
    if (!existsSync(directory)) return false;
    rmSync(directory, { recursive: true, force: false });
    return true;
  }

  restore(backupId, { stopped = false } = {}) {
    if (stopped !== true) throw new Error('backup_restore_stop_required');
    const manifest = this.readManifest(backupId);
    const verified = this.verify(backupId);
    if (!verified.valid) throw new Error(`backup_restore_${verified.error}`);
    if (manifest.keyId !== this.keyId || manifest.encryption !== 'aes-256-gcm') throw new Error('backup_restore_key_mismatch');
    const targetOf = filePath => {
      for (const [prefix, target] of Object.entries(this.restoreTargets)) if (filePath.startsWith(`${prefix}/`)) return { target, relativePath: filePath.slice(prefix.length + 1) };
      if (COPY_NAMES.some(name => filePath === name || filePath.startsWith(`${name}/`))) return { target: this.dataDir, relativePath: filePath };
      throw new Error('backup_restore_path_not_allowed');
    };
    for (const file of manifest.files) targetOf(file.path);
    const protection = this.create();
    const stages = new Map();
    const switches = [];
    let switchedAll = false;
    try {
      for (const entry of manifest.files) {
        const destination = targetOf(entry.path);
        if (!stages.has(destination.target)) {
          mkdirSync(resolve(destination.target, '..'), { recursive: true, mode: 0o700 });
          stages.set(destination.target, mkdtempSync(join(resolve(destination.target, '..'), '.coo-restore-stage-')));
        }
        const target = join(stages.get(destination.target), ...destination.relativePath.split('/'));
        mkdirSync(join(target, '..'), { recursive: true, mode: 0o700 });
        writeFileSync(target, this.readFile(backupId, entry.path), { flag: 'wx', mode: 0o600 });
      }
      const lockFile = join(this.dataDir, '.sync-server.pid');
      if (existsSync(lockFile) && stages.has(this.dataDir)) writeFileSync(join(stages.get(this.dataDir), '.sync-server.pid'), readFileSync(lockFile), { flag: 'wx', mode: 0o600 });
      for (const [target, staging] of stages) {
        const rollback = join(resolve(target, '..'), `.coo-pre-restore-${randomUUID()}`);
        const record = { target, staging, rollback, moved: false, switched: false };
        switches.push(record);
        if (existsSync(target)) { renameSync(target, rollback); record.moved = true; }
        renameSync(staging, target);
        record.switched = true;
      }
      switchedAll = true;
      for (const item of switches) if (item.moved) { try { rmSync(item.rollback, { recursive: true, force: true }); } catch { /* The protected backup remains available. */ } }
      return { backupId, protectionBackupId: protection.backupId, restoredAt: new Date().toISOString() };
    } catch (error) {
      if (!switchedAll) for (const item of [...switches].reverse()) {
          if (item.switched && existsSync(item.target)) rmSync(item.target, { recursive: true, force: true });
          if (item.moved && existsSync(item.rollback) && !existsSync(item.target)) renameSync(item.rollback, item.target);
        }
      throw error;
    } finally {
      for (const staging of stages.values()) if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
    }
  }
}

export function createBackupStore(options) { return new BackupStore(options); }
