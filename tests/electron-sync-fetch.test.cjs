const { app, net } = require('electron');
const { createServer } = require('node:http');

const credential = 'Bearer fixture-electron-sync-token';
const server = createServer((request, response) => {
  response.writeHead(request.headers.authorization === credential ? 204 : 401).end();
});

function finish(code) {
  server.close(() => app.exit(code));
}

app.whenReady().then(() => {
  server.listen(0, '127.0.0.1', async () => {
    try {
      const address = server.address();
      const response = await net.fetch(`http://127.0.0.1:${address.port}/sync`, { headers: { authorization: credential } });
      if (response.status !== 204) throw new Error('authorization header was not received');
      process.stdout.write('Electron sync fetch passed\n');
      finish(0);
    } catch {
      process.stderr.write('Electron sync fetch failed\n');
      finish(1);
    }
  });
}).catch(() => {
  process.stderr.write('Electron sync fetch failed\n');
  finish(1);
});
