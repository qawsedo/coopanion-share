# Coopanion Remaining Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete shared extensions, remote device control, backup and migration, Windows x64 publishing, and production deployment as one ordered, testable implementation.

**Architecture:** Extend the existing single sync service with separate storage and API modules while keeping Core data and device credentials behind their current interfaces. Desktop changes stay in `app/`; the console consumes authenticated service APIs; production remains Docker Compose with data volumes separated from images.

**Tech Stack:** Node.js 24, SQLite, WebSocket, Electron IPC, TypeScript console, Docker Compose, Electron Builder, Vitest.

---

## Phase 1: Shared Extensions

**Goal:** Publish installed or uploaded extensions to the server, synchronize immutable versions and shared data, and keep enablement independent on each computer.

**Architecture:** Add an encrypted SQLite extension catalog and content-addressed package store to `sync-server`; expose authenticated upload/import/version/device APIs. Add a desktop extension synchronizer that installs verified packages atomically and records enablement in device-local state; reuse `extension-data` change-log objects for explicitly shared paths.

### Task 1: Define extension package and device-state contracts

**Files:** Create `app/sync/extension-manifest.cjs`, `app/sync/extension-policy.cjs`; test `tests/sync-extension-manifest.test.js`.

- [ ] Write failing tests for package identity, SHA-256, byte count, ZIP traversal rejection, `link:`/`file:` rejection, and default private data paths.
- [ ] Run `node node_modules/vitest/vitest.mjs run tests/sync-extension-manifest.test.js`; expect missing-validator failures.
- [ ] Implement `readExtensionManifest(buffer)`, `validateExtensionArchive(buffer)`, `classifyExtensionPath(path)`, and `sharedExtensionObjectId(name, path)` using the existing archive/path rules.
- [ ] Run the focused test and commit `test: define extension package contracts` followed by `feat: validate shared extension packages`.

### Task 2: Add server extension repository storage

**Files:** Create `sync-server/extensions.mjs`; modify `sync-server/store.mjs`, `sync-server/server.mjs`, `sync-server/index.mjs`, `sync-server/docker-compose.yml`; test `tests/sync-extension-server.test.ts`.

- [ ] Test authenticated ZIP upload, duplicate-SHA idempotency, immutable version listing, package download, logical withdrawal, and account/device isolation.
- [ ] Add `extension_packages`, `extension_versions`, `extension_devices`, and `extension_imports` SQLite tables; encrypt package bytes with the server key and keep digest/size metadata separate.
- [ ] Implement repository methods `publish`, `listVersions`, `readPackage`, `withdraw`, `setDevicePolicy`, and `deviceState`.
- [ ] Add session/CSRF routes for mutations and device-token routes for downloads; enforce a 256 MiB package limit before disk publication.
- [ ] Mount `./extensions:/extensions` as a separate service volume.
- [ ] Run `node node_modules/vitest/vitest.mjs run tests/sync-extension-server.test.ts`; commit `feat: add encrypted extension repository`.

### Task 3: Publish built-in market installs and desktop imports

**Files:** Create `app/sync/extension-publisher.cjs`; modify `console/advanced/features/extensions/index.ts`, all extension locale strings, `app/main.cjs`, `app/settings-preload.cjs`; test `tests/sync-extension-publisher.test.js`.

- [ ] Test that successful `/api/extensions/install` publishes with `source: market`, while publication failure leaves local installation successful and retryable.
- [ ] Implement installed-package discovery, archive validation, stable operation IDs, and upload retry through `createSyncClient`.
- [ ] Add `settings:sync:publish-extension` IPC and a console action defaulting to all account devices; show publication status and retry errors.
- [ ] Add computer-import action using the same validator; never import `link:` or `file:` packages.
- [ ] Run focused tests and `pnpm run typecheck:web`; commit `feat: publish installed extensions to sync server`.

### Task 4: Install versions and preserve local enablement

**Files:** Create `app/sync/extension-agent.cjs`; modify `app/main.cjs`, `app/settings-preload.cjs`, `app/sync/runner.cjs`, `console/advanced/features/extensions/index.ts`; test `tests/sync-extension-agent.test.js`.

- [ ] Test download verification, atomic staging, rollback on install failure, version lock, and enablement preservation.
- [ ] Implement `syncExtensionVersions()` with response digest/archive validation, sibling temporary staging, atomic replacement, and rollback.
- [ ] Store device-local state in `home/companion/sync/extensions.json` with installed version, enabled flag, auto-update, lock, and last error.
- [ ] Add enable/disable and lock/unlock controls using Core extension APIs; never alter enablement during package synchronization.
- [ ] Run focused and existing extension tests; commit `feat: sync extension versions per device`.

### Task 5: Synchronize declared shared extension data

**Files:** Modify `app/sync/source-coordinator.cjs`, `app/sync/client.cjs`, `sync-server/server.mjs`, `sync-server/store.mjs`, `sync-server/public/app.js`; test `tests/sync-extension-data.test.js`.

- [ ] Test shared-path allowlisting, private-path rejection, two-device changes, conflict branching, resolution, and local changes during resolution.
- [ ] Emit `extension-data` objects from declared shared paths and validate the same policy on the server.
- [ ] Reject API keys, session files, caches, temporary files, absolute paths, and unlisted paths at both boundaries.
- [ ] Reuse the conflict page with extension ID/path labels and immutable branch payloads.
- [ ] Run focused and full tests; commit `feat: synchronize shared extension data`.

### Task 6: Document and verify extensions

- [ ] Update both READMEs and both `sync-server` READMEs with market installation, upload/import, sharing policy, and device enablement behavior.
- [ ] Run `pnpm run test`, `pnpm run test:worlds`, `pnpm run typecheck`, `pnpm run typecheck:web`, and `pnpm run typecheck:worlds`.
- [ ] Commit `docs: document shared extension synchronization`.

## Phase 2: Remote Device Agent

**Goal:** Let the browser request screen, input, microphone, and camera actions while the desktop confirms every request or grants a scoped timed/permanent capability.

**Architecture:** Add a device-bound WebSocket relay and SQLite request/grant/audit tables to the sync server. Electron exposes a confirmation IPC surface; the existing desktop-pet CUA implementation remains the executor. Media is streamed in memory and never written by the server.

### Task 7: Define remote request and grant contracts

**Files:** Create `app/sync/remote-agent-protocol.cjs`; test `tests/sync-remote-agent-protocol.test.js`.

- [ ] Test request schema, capabilities (`screen`, `input`, `microphone`, `camera`), expiry limits, idempotency, and summary redaction.
- [ ] Implement `parseRemoteRequest`, `parseGrantChoice`, `grantExpiresAt`, and `auditSummary` with payload and duration limits.
- [ ] Run focused tests; commit `feat: define remote agent protocol`.

### Task 8: Add relay, grants, and audit storage

**Files:** Create `sync-server/remote-agent.mjs`; modify `sync-server/store.mjs`, `sync-server/server.mjs`; test `tests/sync-remote-agent-server.test.ts`.

- [ ] Test account authorization, target-device checks, disconnected devices, expiry, duplicate request IDs, cancellation, and audit rows without media payloads.
- [ ] Add `remote_requests`, `remote_grants`, and `remote_audit` tables with hashed grants and active-grant indexes.
- [ ] Implement gateway registration, browser request creation, desktop response forwarding, disconnect cancellation, and audit finalization.
- [ ] Add CSRF-protected session routes for requests, cancellation, grants, and revoke; authenticate device WebSockets with device tokens.
- [ ] Run focused tests; commit `feat: add remote agent relay and audit storage`.

### Task 9: Add desktop confirmation and capability persistence

**Files:** Create `app/sync/remote-agent.cjs`, `app/sync/remote-permissions.cjs`; modify `app/main.cjs`, `app/settings-preload.cjs`; test `tests/sync-remote-agent-desktop.test.js`.

- [ ] Test default deny, one-shot, 10-minute, one-hour, end-of-day, permanent grant, per-capability isolation, revoke, timeout, and shutdown cancellation.
- [ ] Store capability/expiry only in `home/companion/sync/remote-permissions.json`.
- [ ] Implement a desktop confirmation window showing source, device, capability, summary, countdown, and choices; require a second confirmation for permanent trust.
- [ ] Route approved requests to existing CUA screen/input methods and explicit OS media APIs; reject unsupported capabilities before execution.
- [ ] Run focused desktop tests; commit `feat: require desktop confirmation for remote actions`.

### Task 10: Add browser device-control page

**Files:** Create `console/features/remote.ts`, `console/features/remote.css`; modify `console/index.ts` and all locale strings; test `tests/console-remote.test.ts`.

- [ ] Test device selection, request status, cancellation, grant listing/revocation, inaccessible devices, and page availability.
- [ ] Implement screen preview, typed action summaries, microphone/camera start/stop, cancellation, and redacted audit table; do not expose arbitrary JavaScript or shell commands.
- [ ] Run `pnpm run typecheck:web`, focused console tests, and `pnpm run console:layout`; commit `feat: add remote device control page`.

### Task 11: Verify CUA and security boundaries

- [ ] Add fake-device WebSocket integration tests with real request storage and scripted CUA adapters.
- [ ] Verify media payloads are never written server-side and browser sessions cannot invoke device routes directly.
- [ ] Run all repository checks; commit `test: cover remote agent expiry and revocation`.

## Phase 3: Backup and Migration

**Goal:** Schedule encrypted backups with configurable retention and remote storage, protect state before restore, and guide a new computer through restore, merge, or keep-local choices.

**Architecture:** Store backup metadata/jobs in SQLite; copy encrypted database/object/extension files into immutable backup directories and optionally upload through an S3-compatible adapter. Desktop restore uses existing snapshot staging plus a pre-restore protection upload.

### Task 12: Add backup manifest and retention primitives

**Files:** Create `sync-server/backup-format.mjs`, `sync-server/backup-store.mjs`; test `tests/sync-backup-format.test.ts`.

- [ ] Test manifest fields, SHA-256/byte validation, path allowlist, incomplete backup detection, and retention selection for 1, 30, and 3650 days.
- [ ] Implement `createBackupManifest`, `verifyBackupManifest`, `selectExpiredBackups`, and immutable staged writes including SQLite/WAL, encrypted objects, extension packages, and download manifest.
- [ ] Reject missing key identity, traversal, changed bytes, and partial manifests.
- [ ] Run focused tests; commit `feat: add verified backup manifests`.

### Task 13: Add scheduled local and remote backup jobs

**Files:** Create `sync-server/backup-scheduler.mjs`, `sync-server/backup-remote.mjs`; modify `sync-server/store.mjs`, `sync-server/server.mjs`, `sync-server/index.mjs`, `sync-server/docker-compose.yml`; test `tests/sync-backup-scheduler.test.ts`.

- [ ] Test daily timezone scheduling, manual run, retry backoff, no overwrite of last success, retention cleanup, and remote upload failure reporting.
- [ ] Add `backup_settings`, `backup_jobs`, and `backups` tables with next-run, attempts, status, and error fields.
- [ ] Implement defaults of 03:00 Asia/Shanghai and 30 days, validation for 1–3650 days, and an unref timer.
- [ ] Implement an S3-compatible adapter with explicit endpoint, bucket, prefix, access key, and secret variables; never log secrets.
- [ ] Add admin routes for settings, list, run-now, verify, retry, and delete; require CSRF for mutations.
- [ ] Run focused tests; commit `feat: schedule retained local and remote backups`.

### Task 14: Add protected restore and rollback

**Files:** Modify `sync-server/backup-store.mjs`, `sync-server/server.mjs`, `app/sync/desktop-manager.cjs`, `app/sync/client.cjs`; test `tests/sync-backup-restore.test.ts`, `tests/sync-desktop-manager.test.js`.

- [ ] Test protection snapshot creation, corrupted archive rejection, wrong-key rejection, staging cleanup, atomic-switch failure, and recovery to the original state.
- [ ] Create a protected server snapshot before restore and retain it until completion.
- [ ] Add desktop methods `compareRemote()`, `restoreWithProtection()`, and `keepLocal()` while preserving sibling local backups.
- [ ] Keep device credentials, private extension data, and enablement out of server restore application.
- [ ] Run focused tests; commit `feat: protect restores and guide migration choices`.

### Task 15: Add console backup and migration pages

**Files:** Create `console/features/backups.ts`, `console/features/backups.css`; modify `console/features/sync.ts`, `console/index.ts`, all needed locale strings; test `tests/console-backups.test.ts`.

- [ ] Test settings validation, status rendering, run-now, verify, retry, retention display, and migration choices.
- [ ] Implement schedule/timezone/retention fields, local/remote status, usage, last-error state, and backup records.
- [ ] Add migration wizard after pairing: local scan, compare summary, restore/merge/keep-local choice, progress, and final backup path.
- [ ] Run `pnpm run typecheck:web`, `pnpm run console:layout`, focused tests; commit `feat: add backup and migration console`.

### Task 16: Document and verify backups

- [ ] Update both READMEs and both `sync-server` READMEs with backup variables, retention, restore protection, remote storage, and key-loss behavior.
- [ ] Run all repository checks and Docker staging backup/restore smoke tests.
- [ ] Commit `docs: document backup retention and migration`.

## Phase 4: Windows x64 Release and Production Deployment

**Goal:** Publish a verified Windows x64 installer from the web console and deploy safely to `desk-share.axxdww.top` with staging gates and rollback.

**Architecture:** Keep `scripts/pack.ts` and add release manifest/signature checks plus a Docker-mounted artifact directory. Deploy immutable image tags with separately backed-up data volumes; the reverse proxy remains the only public entry point.

### Task 17: Make Windows x64 publication deterministic

**Files:** Create `scripts/verify-sync-download.mjs`; modify `scripts/pack.ts`, `scripts/publish-sync-download.mjs`; test `tests/windows-release-manifest.test.js`.

- [ ] Test artifact name, version match, non-empty bytes, SHA-256, and rejection of ARM64/portable inputs.
- [ ] Add explicit x64 validation and atomic copy/manifest write with build commit, version, bytes, SHA-256, and timestamp.
- [ ] Implement a read-only verifier that streams the installer hash.
- [ ] Run focused tests; commit `feat: verify Windows x64 download artifacts`.

### Task 18: Add staging deployment and smoke checks

**Files:** Create `scripts/sync-staging-smoke.mjs`; modify `sync-server/docker-compose.yml`, `sync-server/Dockerfile`, both sync-server READMEs; test `tests/sync-staging-smoke.test.js`.

- [ ] Test health, login, pairing, extension listing, remote authorization denial, backup status, and Windows download with a fixture artifact.
- [ ] Implement temporary data/download volumes, generated credentials, bounded waits, and `finally` cleanup.
- [ ] Add image version/commit labels and fail startup when required security variables are missing.
- [ ] Run `docker compose config --quiet`, image build, and smoke script; commit `test: add sync staging smoke checks`.

### Task 19: Add production deployment and rollback scripts

**Files:** Create `scripts/deploy-sync-production.ps1`, `scripts/rollback-sync-production.ps1`, `scripts/check-sync-production.mjs`; modify `.gitignore` and sync-server READMEs.

- [ ] Implement preflight checks for Docker, `.env`, disk space, backup destination, artifact manifest, and HTTPS endpoint.
- [ ] Implement preflight backup, image build/tag, Compose restart, health wait, login/sync/download checks, and previous-tag recording.
- [ ] Implement rollback without deleting `data`, `core-data`, `extensions`, `downloads`, or backups.
- [ ] Implement HTTPS, certificate, health, login, metadata, and response-hash checks.
- [ ] Run scripts against local staging Compose; commit `feat: add sync deployment and rollback automation`.

### Task 20: Add production proxy and monitoring

**Files:** Create `sync-server/Caddyfile.example`, `sync-server/monitoring.mjs`; modify `sync-server/docker-compose.yml`; test `tests/sync-production-config.test.ts`.

- [ ] Test proxy-only Core exposure, HTTPS redirect, security headers, upload limits, and health behavior.
- [ ] Add a reverse-proxy example for `desk-share.axxdww.top` forwarding only to `127.0.0.1:${SYNC_PORT}`.
- [ ] Add monitoring for container health, disk usage, backup age, failed jobs, queue growth, and remote authorization errors; expose summaries only through authenticated admin routes.
- [ ] Run config tests; commit `feat: monitor sync production health`.

### Task 21: Final release and deployment verification

- [ ] Build Windows x64, run `scripts/verify-sync-download.mjs`, publish the artifact directory, and verify web download bytes.
- [ ] Run all commands required by `AGENTS.md` plus Docker staging smoke tests.
- [ ] Deploy only after checks pass; run the production checker against `https://desk-share.axxdww.top`.
- [ ] Record image tag, artifact manifest, backup ID, health result, and rollback tag under `scratch/`.
- [ ] Never commit `.env`, data volumes, installer binaries, or private keys.
