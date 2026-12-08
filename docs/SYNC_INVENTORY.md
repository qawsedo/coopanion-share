Owner: `core/sync-inventory.ts` and `app/sync/extension-inventory.cjs`.

Core reports bundled packages and direct installed dependencies through `companion:sync-inventory`. Package versions come from package metadata. Running versions come from the loaded records. A changed installation retains its running version until restart. Transitive dependencies are excluded.

The main process merges direct package metadata before syncing. Its encrypted inventory stores local package roots, deployment data root and World configuration separately from account metadata. Account reports contain no local context. Generations increase when the complete content changes; acknowledgements are tracked per connection. Failed reads preserve the previous content as stale and prevent a replacement report.
