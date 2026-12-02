import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { createBackupManifest, verifyBackupManifest, validPath } from './backup-format.mjs';

const COPY_NAMES = ['sync.sqlite', 'sync.sqlite-wal', 'sync.sqlite-shm', 'objects', 'extensions'];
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
      const primary = collect(this.dataDir).filter(file => COPY_NAMES.some(name => file.path === name || file.path.startsWith(`${name}/`)));
      const extra = Object.entries(this.extraSources).flatMap(([prefix, directory]) => collect(directory).map(file => ({ ...file, path: `${prefix}/${file.path}` })));
      const files = [...primary, ...extra].filter(file => validPath(file.path)).map(file => ({ ...file, bytes: this.encrypt(file.bytes) }));
      const manifest = createBackupManifest({ backupId, createdAt: now, keyId: this.keyId, files, encryption: 'aes-256-gcm' });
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
    return verifyBackupManifest(manifest, files);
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
