import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync, fsyncSync } from 'node:fs';
import { join, resolve } from 'node:path';

const processStartedAt = Math.floor(Date.now() - process.uptime() * 1000);

function processExists(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code === 'EPERM'; }
}

export function acquireDataLock(dataDir) {
  const directory = resolve(dataDir);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, '.sync-server.pid');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const descriptor = openSync(file, 'wx', 0o600);
      try { writeFileSync(descriptor, `${process.pid} ${processStartedAt}\n`); fsyncSync(descriptor); }
      finally { closeSync(descriptor); }
      let released = false;
      return Object.freeze({ file, release() {
        if (released) return;
        released = true;
        try {
          const [pidText, startedAtText] = readFileSync(file, 'utf8').trim().split(/\s+/u);
          if (Number(pidText) === process.pid && Number(startedAtText) === processStartedAt) unlinkSync(file);
        }
        catch (error) { if (error?.code !== 'ENOENT') throw error; }
      } });
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      let pid;
      let startedAt;
      try {
        const [pidText, startedAtText] = readFileSync(file, 'utf8').trim().split(/\s+/u);
        pid = Number(pidText);
        startedAt = Number(startedAtText);
      }
      catch (readError) { if (readError?.code === 'ENOENT') continue; throw readError; }
      if (Number.isSafeInteger(pid) && pid > 0 && processExists(pid)
        && (pid !== process.pid || startedAt === processStartedAt)) throw new Error('sync_server_already_running');
      try { unlinkSync(file); } catch (removeError) { if (removeError?.code !== 'ENOENT') throw removeError; }
    }
  }
  throw new Error('sync_server_lock_contention');
}
