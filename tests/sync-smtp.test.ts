import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSmtpMailer } = require('../sync-server/smtp.mjs') as {
  createSmtpMailer(url: string, from: string, options: { connect: (options: unknown) => FakeSocket; to: string }):
    (message: { notificationId: string; conflict: { id: string; baseRevision: null; objectType?: string; branches: Array<{ deviceName: string; createdAt: string }> } }) => Promise<void>;
};

class FakeSocket extends EventEmitter {
  writes: string[] = [];
  setTimeout() { return this; }
  write(value: string) {
    this.writes.push(value);
    const response = value === 'EHLO coopanion.local\r\n' ? '250 fixture\r\n'
      : value === 'DATA\r\n' ? '354 continue\r\n'
        : value.startsWith('AUTH PLAIN ') ? '235 accepted\r\n'
          : value === 'QUIT\r\n' ? '221 bye\r\n'
            : value === '.\r\n' || value.endsWith('\r\n.\r\n') ? '250 queued\r\n' : '250 accepted\r\n';
    queueMicrotask(() => this.emit('data', Buffer.from(response)));
    return true;
  }
  destroy() { this.emit('close'); return this; }
}

describe('SMTP conflict mailer', () => {
  it('sends a stable notification id and branch summary without snapshot content', async () => {
    const socket = new FakeSocket();
    const connect = () => { queueMicrotask(() => socket.emit('data', Buffer.from('220 fixture\r\n'))); return socket; };
    const mailer = createSmtpMailer('smtps://user:pass@mail.example.test', 'sync@example.test', {
      connect,
      to: 'owner@example.test',
    });
    await mailer({ notificationId: 'conflict-fixture-id', conflict: {
      id: 'conflict-fixture-id', baseRevision: null, objectType: 'memory',
      branches: [{ deviceName: 'fixture laptop', createdAt: '2026-11-30T00:00:00.000Z' }],
    } });
    const transcript = socket.writes.join('');
    expect(transcript).toContain('Message-ID: <conflict-fixture-id@coopanion.local>');
    expect(transcript).toContain('fixture laptop');
    expect(transcript).toContain('Object type: memory');
    expect(transcript).toContain('owner@example.test');
    expect(transcript).not.toContain('memory body');
  });

  it('rejects non-TLS SMTP URLs and malformed recipients', () => {
    expect(() => createSmtpMailer('smtp://mail.example.test', 'sync@example.test', { connect: () => new FakeSocket(), to: 'owner@example.test' })).toThrow('smtp_url_must_use_smtps');
    const mailer = createSmtpMailer('smtps://mail.example.test', 'sync@example.test', { connect: () => new FakeSocket(), to: 'invalid' });
    return expect(mailer({ notificationId: 'conflict-fixture-id', conflict: { id: 'conflict-fixture-id', baseRevision: null, branches: [] } }))
      .rejects.toThrow('invalid notification recipient');
  });
});
