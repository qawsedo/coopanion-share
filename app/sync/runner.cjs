function createSyncRunner({ syncOnce, intervalMs = 30_000, onResult = () => {} }) {
  let stopped = false;
  let active = null;

  async function run() {
    if (stopped) return null;
    if (active) return active;
    active = Promise.resolve().then(syncOnce).then((result) =>
      Promise.resolve(onResult({ result, error: null })).then(() => result),
    (error) => Promise.resolve(onResult({ result: null, error })).then(() => null))
      .finally(() => { active = null; });
    return active;
  }

  const timer = setInterval(() => { void run(); }, intervalMs);
  timer.unref?.();
  return Object.freeze({
    coreReady: run,
    connected: run,
    syncNow: run,
    stop() { stopped = true; clearInterval(timer); },
  });
}

module.exports = { createSyncRunner };
