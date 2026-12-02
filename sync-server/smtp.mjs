import { connect as tlsConnect } from 'node:tls';

const ADDRESS = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/u;

function reply(socket) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let lines = [];
    const cleanup = () => { socket.off('data', onData); socket.off('error', onError); };
    const onError = error => { cleanup(); reject(error); };
    const onData = chunk => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const end = buffer.indexOf('\r\n');
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        lines.push(line);
        if (/^\d{3} /u.test(line)) { cleanup(); resolve({ code: Number(line.slice(0, 3)), lines }); return; }
      }
    };
    socket.on('data', onData);
    socket.on('error', onError);
  });
}

function command(socket, value) {
  const response = reply(socket);
  socket.write(value);
  return response;
}

function address(value, name) {
  if (typeof value !== 'string' || !ADDRESS.test(value)) throw new TypeError(`invalid ${name}`);
  return value;
}

export function createSmtpMailer(smtpUrl, from, { connect = tlsConnect, to: configuredRecipient = null } = {}) {
  const url = new URL(smtpUrl);
  if (url.protocol !== 'smtps:' || !url.hostname) throw new TypeError('smtp_url_must_use_smtps');
  const sender = address(from, 'smtp sender');
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const port = Number(url.port || 465);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('invalid smtp port');

  return async function send({ to = configuredRecipient, notificationId, conflict }) {
    const recipient = address(to, 'notification recipient');
    const socket = connect({ host: url.hostname, port, servername: url.hostname });
    socket.setTimeout(20_000, () => socket.destroy(new Error('smtp_timeout')));
    try {
      const greeting = await reply(socket);
      if (greeting.code !== 220) throw new Error('smtp_greeting_rejected');
      if ((await command(socket, 'EHLO coopanion.local\r\n')).code !== 250) throw new Error('smtp_ehlo_rejected');
      if (user || password) {
        if ((await command(socket, `AUTH PLAIN ${Buffer.from(`\0${user}\0${password}`).toString('base64')}\r\n`)).code !== 235) throw new Error('smtp_auth_rejected');
      }
      if ((await command(socket, `MAIL FROM:<${sender}>\r\n`)).code !== 250) throw new Error('smtp_sender_rejected');
      if (![250, 251].includes((await command(socket, `RCPT TO:<${recipient}>\r\n`)).code)) throw new Error('smtp_recipient_rejected');
      if ((await command(socket, 'DATA\r\n')).code !== 354) throw new Error('smtp_data_rejected');
      const branchLines = conflict.branches.map(branch => `- ${branch.deviceName}: ${branch.createdAt}`).join('\r\n');
      const text = [
        'A Coopanion sync conflict needs your review.',
        `Conflict: ${conflict.id}`,
        `Object type: ${conflict.objectType ?? 'snapshot'}`,
        `Common revision: ${conflict.baseRevision ?? 'none'}`,
        `Branches: ${conflict.branches.length}`,
        branchLines,
        'Open the signed-in sync page to compare and merge the saved versions.',
      ].filter(Boolean).join('\r\n').replace(/^\./gmu, '..');
      const message = [
        `From: <${sender}>`, `To: <${recipient}>`, 'Subject: Coopanion sync conflict needs review',
        `Date: ${new Date().toUTCString()}`, `Message-ID: <${notificationId}@coopanion.local>`,
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', text, '.', '',
      ].join('\r\n');
      if ((await command(socket, message)).code !== 250) throw new Error('smtp_message_rejected');
      await command(socket, 'QUIT\r\n');
    } finally { socket.destroy(); }
  };
}

export { address as validateEmailAddress };
