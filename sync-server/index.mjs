import { resolve } from 'node:path';
import { createSyncServer } from './server.mjs';
import { createSmtpMailer, validateEmailAddress } from './smtp.mjs';
import { acquireDataLock } from './process-lock.mjs';

function encryptionKey(value) {
  if (typeof value !== 'string') throw new Error('missing encryption key');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== value) throw new Error('invalid encryption key');
  return decoded;
}

const port = Number(process.env.PORT ?? 8791);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid port');
const bootstrapToken = process.env.SYNC_BOOTSTRAP_TOKEN;
const ownerEmail = process.env.SYNC_OWNER_EMAIL;
const ownerPasswordHash = process.env.SYNC_OWNER_PASSWORD_HASH;
if (!ownerEmail || !ownerPasswordHash) throw new Error('missing owner account credentials');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(ownerEmail) || !/^scrypt\$[A-Za-z0-9_-]{20,}\$[A-Za-z0-9_-]{80,}$/u.test(ownerPasswordHash)) {
  throw new Error('invalid owner account credentials');
}

const smtpParts = [process.env.SYNC_SMTP_URL, process.env.SYNC_SMTP_FROM, process.env.SYNC_NOTIFY_EMAIL];
if (smtpParts.some(Boolean) && !smtpParts.every(Boolean)) throw new Error('configure all SMTP notification variables');
const mailer = smtpParts.every(Boolean) ? createSmtpMailer(smtpParts[0], smtpParts[1], {
  to: validateEmailAddress(smtpParts[2], 'notification recipient'),
}) : null;
const s3Required = [process.env.SYNC_BACKUP_S3_ENDPOINT, process.env.SYNC_BACKUP_S3_BUCKET, process.env.SYNC_BACKUP_S3_ACCESS_KEY, process.env.SYNC_BACKUP_S3_SECRET_KEY];
if (s3Required.some(Boolean) && !s3Required.every(Boolean)) throw new Error('configure all required S3 backup variables');
const backupRemote = s3Required.every(Boolean) ? {
  endpoint: s3Required[0], bucket: s3Required[1], accessKey: s3Required[2], secretKey: s3Required[3],
  prefix: process.env.SYNC_BACKUP_S3_PREFIX ?? '', region: process.env.SYNC_BACKUP_S3_REGION ?? 'us-east-1',
} : null;

const dataDir = resolve(process.env.SYNC_DATA_DIR ?? '/data');
const dataLock = acquireDataLock(dataDir);
let server;
try {
server = createSyncServer({
  dataDir,
  ...(bootstrapToken ? { bootstrapToken } : {}),
  ownerEmail,
  ownerPasswordHash,
  ...(process.env.SYNC_CORE_SERVICE_TOKEN ? { coreServiceToken: process.env.SYNC_CORE_SERVICE_TOKEN } : {}),
  encryptionKey: encryptionKey(process.env.SYNC_ENCRYPTION_KEY),
  mailer,
  consoleDir: process.env.SYNC_CONSOLE_DIR ? resolve(process.env.SYNC_CONSOLE_DIR) : null,
  downloadsDir: process.env.SYNC_DOWNLOADS_DIR ? resolve(process.env.SYNC_DOWNLOADS_DIR) : null,
  extensionDir: process.env.SYNC_EXTENSIONS_DIR ? resolve(process.env.SYNC_EXTENSIONS_DIR) : null,
  backupDir: process.env.SYNC_BACKUP_DIR ? resolve(process.env.SYNC_BACKUP_DIR) : null,
  backupRemote,
  coreOrigin: process.env.SYNC_CORE_ORIGIN ?? null,
  coreDataDir: process.env.SYNC_CORE_DATA_DIR ? resolve(process.env.SYNC_CORE_DATA_DIR) : null,
  coreSyncIntervalMs: Number(process.env.SYNC_CORE_SYNC_INTERVAL_MS ?? 30_000),
});
} catch (error) { dataLock.release(); throw error; }
server.once('close', dataLock.release);
process.once('exit', dataLock.release);
server.listen(port, '0.0.0.0', () => process.stdout.write(`coopanion sync server on :${port}\n`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => { dataLock.release(); process.exit(0); }));
}
