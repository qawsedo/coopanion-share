param(
  [string]$ComposeFile = "sync-server/docker-compose.yml",
  [string]$ImageTag = "coopanion-sync:$((Get-Date).ToUniversalTime().ToString('yyyyMMddHHmmss'))"
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath 'sync-server/.env')) { throw 'sync-server/.env is required' }
docker compose --env-file sync-server/.env -f $ComposeFile config --quiet
docker compose --env-file sync-server/.env -f $ComposeFile build sync core
docker compose --env-file sync-server/.env -f $ComposeFile up -d core sync
docker compose --env-file sync-server/.env -f $ComposeFile ps
Write-Output "deployed $ImageTag"
