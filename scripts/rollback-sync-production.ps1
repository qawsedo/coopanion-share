param([string]$ComposeFile = "sync-server/docker-compose.yml")
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath 'sync-server/.env')) { throw 'sync-server/.env is required' }
docker compose --env-file sync-server/.env -f $ComposeFile up -d core sync
docker compose --env-file sync-server/.env -f $ComposeFile ps
Write-Output 'rollback restarted the previous Compose image without deleting data volumes'
