<!-- Owner: sync-server/server.mjs, sync-server/store.mjs, sync-server/snapshot-upload-store.mjs, sync-server/batches.mjs, sync-server/index.mjs, sync-server/smtp.mjs, sync-server/Dockerfile.core, sync-server/docker-compose.yml, sync-server/public/app.js, scripts/publish-windows-release.sh, .github/workflows/release.yml, app/sync/client.cjs, app/sync/desktop-manager.cjs, app/sync/snapshot-stream.cjs, app/sync/snapshot-format.cjs, app/sync/change-queue.cjs, app/sync/source-coordinator.cjs, app/sync/extension-publisher.cjs, app/sync/extension-agent.cjs, app/sync/extension-sync.cjs, app/sync/extension-discovery.cjs, app/sync/extension-path-evidence.cjs, app/sync/extension-scope-store.cjs, app/sync/extension-discovery-service.cjs, core/companion.ts, core/sync-inventory.ts, core/notice.ts, console/features/sync.ts, console/advanced/features/worlds/index.ts. -->
# Coopanion personal sync service

Authenticated desktops negotiate `GET /api/v1/capabilities`. Batch protocol 2 records up to 50,000 results in immutable pages of 200 items. `POST /api/v1/batches` starts a batch, `PUT /api/v1/batches/:id/pages/:page` accepts a SHA-256-verified page, and `POST /api/v1/batches/:id/finish` checks contiguous pages and computes result counts. Retrying identical requests preserves the original record; reusing a page with different content returns `409 batch_page_reused`, and finishing with missing pages returns `409 batch_incomplete`.

Devices read batch summaries at `GET /api/v1/batches` and paginated results at `GET /api/v1/batches/:id/items`. Browser sessions use the matching `/api/v1/auth/data/batches` routes. Reads are account-scoped; only the originating device can write a batch. Legacy `/history` and `/history/events` retain their original contracts. Batch records describe reported outcomes; they do not prove that another device has applied the data.

`GET /api/v1/history?protocolVersion=2` and `/api/v1/auth/data/history?protocolVersion=2` return `{ protocolVersion: 2, batches, cursor, hasMore }`. Summaries support the history filters; `limit` is 1–100. Each batch's complete items remain available through its `/batches/:id/items` route in pages of up to 200. Omitting `protocolVersion=2` preserves the legacy event response.

Preview and download routes accept `{ kind: 'batch-item', batchId, itemId }`. The server checks the account's saved item and reads its exact object type and version, including downloads originally uploaded by another device. Memory, conversation, shared configuration and extension data support content access when the item is `uploaded` or `applied` with a concrete version. Legacy Memory and extension files are decoded before preview redaction; downloads return their original file bytes. Explicit `reveal: true` and downloads record the batch/item reference in the access audit. Missing or foreign references return `404`; extension packages, scopes, inventories, pending outcomes and unsupported file-object formats return `415 batch_item_content_unsupported`. Binary legacy files require download.

The service provides account sign-in, device pairing, a server Core web console, encrypted snapshots and an append-only shared change log. Web conversations and model configuration live in the server Core data directory; enrolled desktops sync Memory, transcript records, allowlisted shared configuration and extension data. Immutable extension versions are distributed to enrolled devices while enablement remains device-local.

Connected desktops publish installed packages and their inventory during automatic sync. The server Core reads the account directory through a private read-only route; **World extensions → My Worlds** shows only packages reported as installed by a desktop, with their reporting devices, versions and last report times. The browser has no extension market. Browser sessions cannot publish or withdraw packages, change device installation policy, or install extensions.

`GET /api/v1/capabilities` advertises `inventory: 2`. Devices send a complete `PUT /api/v1/extensions/inventory` report with a per-device generation. Reports include installed packages even when they have never been published. Repeating the same generation and content is idempotent; reusing a generation with different content or sending an older generation returns `409`. Inventory entries carry package and running versions separately. Local package paths and configuration are excluded.

Desktops parse installed and bundled extension source statically without executing package code. Discovered data directories appear in the desktop Devices and sync page; files enter the `extension-data` change stream only after the user approves each complete scan. An external data directory can be selected in the same page. Directory roots remain in encrypted desktop state. Likely credentials, linked or unreadable files are excluded; each file is limited to 256 MiB and the account to 5 GiB. File contents use encrypted resumable objects, while change records retain path and digest metadata. Each scope grant is bound to its reporting device, installed extension version and scan proof; a fresh report replaces that device's prior grants. Scoped v2 object IDs encode extension names and paths as UTF-8 hex and include the scope ID. Account sessions use `GET /api/v1/extensions/inventory` to view installed extensions per desktop and `GET /api/v1/auth/extensions/data` to read synchronized content. Core applies only the adapter for an installed compatible extension; unknown extensions and missing approved target scopes remain pending and retry when Core starts. Application receipts are stored per device, target, object and version. Meme packs move as validated groups, and Core serves their image data through the installed Meme Manager World. Machine apply and capture require the Core service token; the browser proxy denies those calls.

Meme Manager publishes each pack's manifest, source record and images as one version. Core validates every file before replacing the installed pack directory and refreshes its category list after apply. Browser pack edits enter the same pack-group change stream. Conflicting pack versions retain their separate branches; partial transfers leave the prior installed pack intact.

## Run

Use Node.js 24 or Docker Compose. Run `pnpm run build:cortico` from the repository root, then generate a password hash in `sync-server/` with `node password-hash.mjs` and set the owner account and snapshot encryption key:

```sh
cd sync-server
printf 'SYNC_OWNER_EMAIL=%s\nSYNC_OWNER_PASSWORD_HASH=%s\nSYNC_ENCRYPTION_KEY=%s\n' 'owner@example.test' 'paste-generated-scrypt-hash' "$(openssl rand -base64 32)" > .env
chmod 600 .env
mkdir -p data
sudo chown -R 1000:1000 data
chmod 700 data
docker compose up -d --build
```

Compose starts a Core service on the internal network and exposes the sync service as the only entry point. Server Core data, including web model configuration and conversations, lives in `core-data/`; encrypted snapshot data lives in `data/`. Put an HTTPS reverse proxy in front of `127.0.0.1:8791`. Keep `.env`, both data directories, and backups outside source control.

When the HTTPS proxy runs in another Compose project, set `SYNC_DOCKER_NETWORK` to its Docker network, `SYNC_DOCKER_NETWORK_EXTERNAL=true`, and `SYNC_DOCKER_SERVICE_ALIAS` to the name used by the proxy. The default network is created by this Compose project.

On startup, the email and password hash in `.env` are applied to the sole owner account. Changing either value and restarting invalidates existing browser sessions.

The root path serves the Coopanion console. After sign-in, the console reaches the server Core HTTP API and WebSocket through a session- and CSRF-protected proxy. Core has no published host port. The previous snapshot and conflict manager remains at `/manage`.

The Start page shows the Windows download button when `/downloads/manifest.json` and its installer are present with matching size and SHA-256. A verified `v<version>-share.<n>` Windows x64 release atomically replaces the server download files; the previous installer and manifest are retained under `downloads/.previous/`. Only signed-in accounts can download the installer.

## Connect desktop apps

The current test service is at [`https://desk-share.axxdww.top`](https://desk-share.axxdww.top). Sign in to the browser console, create a pairing code on the Devices page, then enter the server URL, code and computer name in the Coopanion settings window. Codes expire after 10 minutes and enroll one device once. Each computer stores its device credential with Electron `safeStorage`.

After pairing, the desktop stores the credential before verifying it with an authenticated server request. It reports connected only after verification succeeds. If verification fails, the settings window keeps a pending state and can retry with the saved credential without consuming another code; pending devices expire after 10 minutes. The account page reports pending verification, authorized and revoked states with the last authenticated time. These states do not indicate current online presence. Older desktop versions become authorized on their first valid authenticated request.

When the server has no snapshot, connect the first computer and select “Sync to server”. A newly connected computer sees the shared snapshot and must select “Restore server data”; the previous local data directory is retained beside the restored one as a backup. When switching computers, publish from the current computer, then select “Check server” on the other. After it reports updated server data, select “Restore server data” before continuing work and publishing. Restore replaces the active data directory and keeps the previous directory as a backup. Sync is currently user-triggered.

If multiple computers edit the same revision, or the server receives another revision after a check, publishing creates a conflict branch. Compare and confirm a merge in the browser console; each computer can then check the server and restore the merged revision.

Connect and enroll each computer separately. Desktop package publication uses the same validator, which rejects `link:` and `file:` dependencies. Browser sessions cannot publish or withdraw packages, change device installation policy, or install extensions. Enrolled devices download shared versions automatically, but enablement stays local. Only approved paths enter the shared change log; credentials, tokens, sessions, caches and temporary files are rejected.

Email reminders are optional. Add an SMTP-over-TLS URL, sender address and recipient address to `.env`:

```dotenv
SYNC_SMTP_URL=smtps://user:password@mail.example.test:465
SYNC_SMTP_FROM=sync@example.test
SYNC_NOTIFY_EMAIL=owner@example.test
```

URL-encode the SMTP username and password. Configure all three values together. With them unset, conflicts remain visible in the console and email is disabled. Pending reminders are stored in SQLite. Failures retry after 1, 5, 30 and 120 minutes, then every 6 hours; the console also offers manual retry. Messages include a conflict id, device names and timestamps, never snapshot contents. A connection failure after SMTP accepts a message can result in a duplicate on retry. Rebuild after changing the values with `docker compose up -d --build`.

## API

Check liveness at `GET /healthz`. The browser signs in at `POST /api/v1/auth/session` with `{ "email", "password" }`. An authenticated, CSRF-protected `POST /api/v1/auth/pairing-codes` returns a one-time code. Desktop pairing uses `POST /api/v1/devices/pair` with `{ "code", "label" }` and receives the device credential once. `GET /api/v1/auth/devices` lists the account's devices; `DELETE /api/v1/auth/devices/<device-id>` revokes a device.

The service has no public registration route. Failed login attempts are limited per source address. The account database stores a password hash instead of the plaintext password.

An authenticated account session can list snapshot revisions with `GET /api/v1/auth/data/snapshots?deviceId=<device-id>&cursor=<cursor>&limit=<count>` and read one revision's manifest with `GET /api/v1/auth/data/snapshots/<revision>/entries?cursor=<cursor>&limit=<count>`. These responses contain metadata only; old revision manifests are indexed when first requested. Content preview and binary download use separate routes.

The account console and desktop settings window read the paginated synchronization history from `GET /api/v1/auth/data/history`. Filters include device, event status, object type, upload or download direction, item status, time range, and a keyword matched against object paths. `POST /api/v1/auth/data/preview` returns text or JSON with likely secrets redacted by default. A user can request the original preview after a confirmation; `POST /api/v1/auth/data/download` returns the original bytes. Both revealing and downloading content create access audit records. Binary snapshot entries must be downloaded. Existing server revisions are indexed as snapshot manifests when requested; events imported from before history tracking have status `unknown`, and their old object payloads are not available for preview.

Device credentials access `GET /api/v1/snapshots/latest`, `GET /api/v1/snapshots/<revision>`, and `POST /api/v1/snapshots`. Upload the gzip snapshot bytes with `Content-Type: application/vnd.coopanion.snapshot+gzip`, `If-Match: none` for the first revision or the current revision id afterwards, and a stable `Idempotency-Key` for retries. Revision metadata includes `formatVersion`, the plaintext SHA-256 and byte count. A new revision returns `201`; an identical retry returns the same revision with `200`. A stale base or a reused key with different content returns `409`.

Device credentials can also append shared object versions with `POST /api/v1/changes`, read pages with `GET /api/v1/changes?after=<cursor>&limit=<count>`, and acknowledge applied pages with `POST /api/v1/changes/ack`. Each append carries a base version, stable operation id and payload SHA-256. Concurrent edits are retained as conflict branches with `409` and do not advance the accepted object head. Replaying an operation does not create another version. `device-config` objects can only be written by their owning device and are omitted from other devices' pages. Payloads are encrypted with the server key.

The change log runs alongside manual snapshots. Core Memory, conversation records and shared configuration are collected by the desktop source coordinator and appended through the encrypted offline queue. An open conflict pauses only its object; other objects continue through the cursor. The signed-in Conflicts page reads branch payloads and submits a selected or edited JSON result with CSRF protection. The server retains immutable branches, rejects stale resolutions and sends summary-only email notifications when SMTP is configured.

Legacy single-request snapshot uploads are limited to 768 MiB. Desktop resumable uploads send 8 MiB chunks through `POST /api/v1/snapshot-uploads`, `PUT /api/v1/snapshot-uploads/<id>/chunks/<index>`, and `POST /api/v1/snapshot-uploads/<id>/finish`. New snapshots store a bounded manifest followed by streamed file bytes, so file and aggregate data size are limited by available server disk space and the filesystem safety margin. Snapshots support up to 50,000 entries. The server reserves space for active sessions, keeps incomplete chunks outside the current revision, and removes inactive sessions after 24 hours. Objects are encrypted with AES-256-GCM and revision metadata is stored in SQLite. The encryption key is not stored with either. Losing it makes stored snapshots unreadable. The server can decrypt snapshots; this is not end-to-end encryption.

The console is served at `/`. Its management API requires the browser session; browser sessions do not replace device tokens. Conflict publication checks the latest revision used for the merge and rejects stale submissions.

## Backup

The service creates encrypted immutable backups under `/backups`. The default schedule is daily at 03:00 in `Asia/Shanghai`, with 30 days retained. The browser console's Backups page can change the time zone, time, retention (1 to 3650 days), run a backup, verify bytes, retry failed jobs, and delete a retained backup. A failed remote upload does not remove the verified local backup.

Set the four required S3 variables to enable remote copies. `PREFIX` and `REGION` are optional. Leave all four required values empty to keep backups local; partial configuration prevents startup:

```dotenv
SYNC_BACKUP_S3_ENDPOINT=https://objects.example.test
SYNC_BACKUP_S3_BUCKET=coopanion-backups
SYNC_BACKUP_S3_PREFIX=account/one
SYNC_BACKUP_S3_REGION=us-east-1
SYNC_BACKUP_S3_ACCESS_KEY=...
SYNC_BACKUP_S3_SECRET_KEY=...
```

Files and manifests use AES-256-GCM with the service encryption key. Losing that key makes backups unreadable. Before a restore, the service makes a protection backup, verifies the selected backup and atomically switches `data/`, `core-data/`, `extensions/` and `downloads/` when present. Run `node sync-server/restore-backup.mjs <backup-id>` only while the service is stopped; the data directory lock prevents a concurrent server from writing during the switch.

The Remote Devices page can list grant records and revoke grants. Desktop presence and request handling are waiting for the Cortico CUA interface, so device online status and remote action execution are unavailable.

For an independent copy, stop the service before copying `data/` and `backups/`. Include the SQLite database, WAL files if present, encrypted `objects/`, backup directories and the encryption key together. Keep an independent backup; server revisions are not a backup of the server.
