function createSyncRunner({ syncOnce, intervalMs = 30_000, onResult = () => {} }) {
  let stopped = false;
  let active = null;

  function run() {
    if (stopped) return Promise.resolve(null);
    if (active) return active;
    active = Promise.resolve().then(syncOnce).then((result) =>
      Promise.resolve(onResult({ result, error: null })).then(() => result),
    (error) => Promise.resolve(onResult({ result: null, error })).then(() => { throw error; }))
      .finally(() => { active = null; });
    return active;
  }

  function runInBackground() { return run().catch(() => null); }

  const timer = setInterval(() => { void runInBackground(); }, intervalMs);
  timer.unref?.();
  return Object.freeze({
    coreReady: runInBackground,
    connected: runInBackground,
    syncNow: run,
    stop() { stopped = true; clearInterval(timer); },
  });
}

module.exports = { createSyncRunner };
