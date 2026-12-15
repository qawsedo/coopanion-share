import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { CHUNK_BYTES, UPLOAD_FORMAT_VERSION, hashBytes, validateChunkDescriptor, validateUploadManifest, validateUploadSession } = require('../app/sync/snapshot-upload-format.cjs');

describe('snapshot upload format', () => {
  const archiveBytes = CHUNK_BYTES + 17;
  const manifest = {
    version: UPLOAD_FORMAT_VERSION,
    archiveSha256: 'a'.repeat(64),
    archiveBytes,
    chunkSize: CHUNK_BYTES,
    chunkCount: 2,
    manifestSha256: 'b'.repeat(64),
  };

  it('validates a multi-chunk archive manifest and descriptors', () => {
    expect(validateUploadManifest(manifest)).toMatchObject(manifest);
    expect(validateChunkDescriptor({ index: 0, bytes: CHUNK_BYTES, sha256: hashBytes(Buffer.alloc(1)) }, manifest).index).toBe(0);
    expect(validateChunkDescriptor({ index: 1, bytes: 17, sha256: hashBytes(Buffer.alloc(1)) }, manifest).bytes).toBe(17);
  });

  it('rejects malformed manifests, sessions, and chunks', () => {
    expect(() => validateUploadManifest({ ...manifest, chunkCount: 1 })).toThrow('upload_invalid_manifest');
    expect(() => validateChunkDescriptor({ index: 2, bytes: 17, sha256: 'a'.repeat(64) }, manifest)).toThrow('upload_invalid_chunk');
    expect(() => validateUploadSession({ uploadId: 'bad', baseRevision: 'none', receivedBytes: 0, totalBytes: 1, status: 'active' })).toThrow('upload_invalid_session');
  });
});
