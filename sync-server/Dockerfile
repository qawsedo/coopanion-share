FROM node:24-alpine
ARG SYNC_IMAGE_VERSION=dev
ARG SYNC_IMAGE_COMMIT=unknown
LABEL org.opencontainers.image.title="Coopanion Sync" \
      org.opencontainers.image.version="$SYNC_IMAGE_VERSION" \
      org.opencontainers.image.revision="$SYNC_IMAGE_COMMIT"
WORKDIR /app
RUN npm_config_registry=https://registry.npmmirror.com \
    npm install --no-save --package-lock=false --no-audit --no-fund fflate@0.8.3 @babel/parser@7.28.5
COPY --chown=node:node app/sync ./app/sync
COPY --chown=node:node sync-server/file-objects.mjs sync-server/file-references.mjs sync-server/extension-receipts.mjs sync-server/extension-bridge.mjs sync-server/batches.mjs sync-server/snapshot-upload-store.mjs ./sync-server/
COPY --chown=node:node sync-server/index.mjs sync-server/server.mjs sync-server/store.mjs sync-server/smtp.mjs sync-server/auth.mjs sync-server/extensions.mjs sync-server/remote-agent.mjs sync-server/backup-format.mjs sync-server/backup-store.mjs sync-server/backup-scheduler.mjs sync-server/backup-remote.mjs sync-server/process-lock.mjs sync-server/restore-backup.mjs sync-server/monitoring.mjs sync-server/content-preview.mjs ./sync-server/
COPY --chown=node:node sync-server/public ./sync-server/public
COPY --chown=node:node build/console ./console
ENV PORT=8791 SYNC_DATA_DIR=/data SYNC_CONSOLE_DIR=/app/console NODE_OPTIONS=--disable-warning=ExperimentalWarning
USER node
EXPOSE 8791
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8791/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "sync-server/index.mjs"]
