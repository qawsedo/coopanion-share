const ALLOWED = new Set(['disk', 'backups', 'jobs', 'remote']);

export function createMonitoring({ read }) {
  if (typeof read !== 'function') throw new TypeError('monitoring reader required');
  return { summary() {
    const value = read();
    return Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {}).filter(([key]) => ALLOWED.has(key)));
  } };
}
