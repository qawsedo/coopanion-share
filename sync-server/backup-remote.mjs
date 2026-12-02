import { createHash, createHmac } from 'node:crypto';
import { validPath } from './backup-format.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();

function encodePath(value) {
  return value.split('/').map(part => encodeURIComponent(part).replace(/[!'()*]/gu, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
}

function signingKey(secret, date, region) {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), 's3'), 'aws4_request');
}

export function createS3BackupRemote({ endpoint, bucket, prefix = '', region = 'us-east-1', accessKey, secretKey, backups, fetchImpl = fetch }) {
  if (![endpoint, bucket, region, accessKey, secretKey].every(value => typeof value === 'string' && value.trim()) || !backups) throw new TypeError('incomplete S3 backup configuration');
  const base = new URL(endpoint);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash
    || (base.protocol === 'http:' && !['localhost', '127.0.0.1', '::1'].includes(base.hostname))) throw new TypeError('invalid S3 endpoint');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/u.test(bucket) || !/^[A-Za-z0-9-]{1,64}$/u.test(region)
    || prefix.split('/').some(part => part === '.' || part === '..' || !/^[A-Za-z0-9._-]*$/u.test(part))) throw new TypeError('invalid S3 location');
  const pathPrefix = [base.pathname.replace(/^\/+|\/+$/gu, ''), bucket, prefix.replace(/^\/+|\/+$/gu, '')].filter(Boolean).join('/');

  async function put(key, bytes) {
    const payload = Buffer.from(bytes);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/gu, '');
    const date = amzDate.slice(0, 8);
    const canonicalUri = `/${encodePath([pathPrefix, key].filter(Boolean).join('/'))}`;
    const url = new URL(canonicalUri, base.origin);
    const payloadHash = sha256(payload);
    const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonicalRequest = `PUT\n${url.pathname}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
    const scope = `${date}/${region}/s3/aws4_request`;
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalRequest)}`;
    const signature = createHmac('sha256', signingKey(secretKey, date, region)).update(stringToSign).digest('hex');
    const response = await fetchImpl(url, { method: 'PUT', body: payload, headers: {
      'content-type': 'application/octet-stream', 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    } });
    if (!response.ok) throw new Error(`s3_upload_failed:${response.status}`);
  }

  return {
    enabled: () => true,
    async upload(backupId) {
      if (!/^[A-Za-z0-9_-]{8,128}$/u.test(backupId)) throw new TypeError('invalid backup id');
      const manifest = backups.readManifest(backupId);
      if (!manifest || manifest.backupId !== backupId || manifest.encryption !== 'aes-256-gcm' || !Array.isArray(manifest.files)) throw new Error('invalid_encrypted_backup');
      for (const file of manifest.files) {
        if (!validPath(file.path)) throw new Error('invalid_backup_path');
        await put(`${backupId}/${file.path}`, backups.readStoredFile(backupId, file.path));
      }
      await put(`${backupId}/manifest.json`, Buffer.from(JSON.stringify(manifest)));
    },
  };
}
