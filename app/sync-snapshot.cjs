/** Source-checkout CLI for offline export, verification and isolated restoration. */
const { writeOfflineSnapshot, readSnapshot, restoreOfflineSnapshot } = require('./sync/offline-snapshot.cjs');
const { snapshotReport } = require('./sync/snapshot-format.cjs');

function main(args) {
  const command = args.shift();
  const schemas = { export: ['source', 'archive', 'stopped'], verify: ['archive'], restore: ['archive', 'target'] };
  const allowed = schemas[command];
  const options = {};
  if (!allowed) throw Object.assign(new Error(), { code: 'snapshot_cli_usage' });
  while (args.length) {
    const option = args.shift().replace(/^--/u, '');
    if (!allowed.includes(option) || option in options) throw Object.assign(new Error(), { code: 'snapshot_cli_usage' });
    const value = option === 'stopped' ? true : args.shift();
    if (value === undefined || (typeof value === 'string' && value.startsWith('--'))) {
      throw Object.assign(new Error(), { code: 'snapshot_cli_usage' });
    }
    options[option] = value;
  }
  if (allowed.some(option => option !== 'stopped' && !(option in options))) {
    throw Object.assign(new Error(), { code: 'snapshot_cli_usage' });
  }
  if (command === 'export') return writeOfflineSnapshot({ sourceDir: options.source, archiveFile: options.archive, stopped: options.stopped });
  if (command === 'verify') return snapshotReport(readSnapshot(options.archive));
  return restoreOfflineSnapshot({ archiveFile: options.archive, targetDir: options.target });
}

try { process.stdout.write(`${JSON.stringify(main(process.argv.slice(2)))}\n`); }
catch (error) {
  process.stderr.write(`${JSON.stringify({ error: error.code ?? 'snapshot_failed' })}\n`);
  process.exitCode = 1;
}
