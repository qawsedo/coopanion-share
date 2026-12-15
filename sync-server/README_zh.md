<!-- Owner: sync-server/server.mjs, sync-server/store.mjs, sync-server/snapshot-upload-store.mjs, sync-server/batches.mjs, sync-server/index.mjs, sync-server/smtp.mjs, sync-server/Dockerfile.core, sync-server/docker-compose.yml, sync-server/public/app.js, scripts/publish-windows-release.sh, .github/workflows/release.yml, app/sync/client.cjs, app/sync/desktop-manager.cjs, app/sync/snapshot-stream.cjs, app/sync/snapshot-format.cjs, app/sync/change-queue.cjs, app/sync/source-coordinator.cjs, app/sync/extension-publisher.cjs, app/sync/extension-agent.cjs, app/sync/extension-sync.cjs, app/sync/extension-discovery.cjs, app/sync/extension-path-evidence.cjs, app/sync/extension-scope-store.cjs, app/sync/extension-discovery-service.cjs, core/companion.ts, core/sync-inventory.ts, core/notice.ts, console/features/sync.ts, console/advanced/features/worlds/index.ts. -->
# Coopanion 个人同步服务

已连接桌面端通过 `GET /api/v1/capabilities` 查询能力。批次协议 2 每次最多记录 50,000 项结果，每页最多 200 项且内容不可修改。`POST /api/v1/batches` 开始批次，`PUT /api/v1/batches/:id/pages/:page` 接收经 SHA-256 校验的结果页，`POST /api/v1/batches/:id/finish` 检查页号连续性并计算结果数量。相同请求可重复提交；同页内容不一致返回 `409 batch_page_reused`，结束时缺页返回 `409 batch_incomplete`。

设备通过 `GET /api/v1/batches` 读取批次摘要，通过 `GET /api/v1/batches/:id/items` 分页读取明细。浏览器会话使用对应的 `/api/v1/auth/data/batches` 路由。读取按账户隔离，只有原始设备可写入批次。旧 `/history` 与 `/history/events` 保留原有契约。批次记录保存上报的操作结果，不能据此认定其他设备已经应用数据。

`GET /api/v1/history?protocolVersion=2` 与 `/api/v1/auth/data/history?protocolVersion=2` 返回 `{ protocolVersion: 2, batches, cursor, hasMore }`。摘要支持历史筛选条件，`limit` 为 1–100。每个批次的完整明细继续通过对应的 `/batches/:id/items` 路由读取，每页最多 200 项。省略 `protocolVersion=2` 时保留旧事件响应。

预览与下载接口接受 `{ kind: 'batch-item', batchId, itemId }`。服务端先校验账户保存的明细，再读取对应对象类型的确切版本；下载记录可以引用另一台设备上传的版本。Memory、对话、共享配置与扩展数据在状态为 `uploaded` 或 `applied` 且具有确切版本时可读取内容。旧格式 Memory 与扩展文件在预览脱敏前解码，下载返回原始文件字节。显式传入 `reveal: true` 或下载时，访问审计记录批次与明细引用。引用不存在或属于其他账户时返回 `404`；扩展包、作用域、清单、待处理结果与不支持的文件对象格式返回 `415 batch_item_content_unsupported`。旧格式二进制文件需下载查看。

服务提供账户登录、设备连接、服务器 Core 网页控制台、加密快照和追加式共享变更日志。网页对话与模型配置保存在服务器 Core 的数据目录；已连接的桌面端同步 Memory、对话记录、白名单共享配置和扩展数据。扩展包按不可变版本保存并分发到已连接设备；扩展是否启用由每台设备本地决定。

已连接的桌面端会在自动同步时发布本机已安装扩展及安装记录。服务器 Core 通过私有只读接口读取账户扩展目录；网页「World 扩展 → 我的 World」只显示桌面端上报为已安装的扩展，并列出各设备、版本和最近上报时间。网页没有扩展市场。网页会话不能发布或撤回程序包、修改设备安装策略或安装扩展。

`GET /api/v1/capabilities` 返回 `inventory: 2`。设备使用单调递增的每设备 generation，通过 `PUT /api/v1/extensions/inventory` 完整上报本机清单。未发布程序包的扩展也会显示。相同 generation 和内容可重复上报；复用 generation 但内容不同或发送旧 generation 返回 `409`。清单分别保存磁盘安装版本和 Core 运行版本，不包含本机路径或配置。

桌面端对已安装和内置扩展进行静态源码分析，不执行扩展代码。发现的数据目录显示在桌面「设备与同步」页；用户逐项批准且扫描完整后，文件才会进入扩展数据变更流。外部目录也可在该页选择。目录路径保存在桌面加密状态中；疑似凭据、链接和不可读文件会排除，单文件上限为 256 MiB，账户总量上限为 5 GiB。文件内容通过加密、可续传的对象保存，变更记录只包含路径和摘要。范围授权绑定上报设备、扩展版本和扫描证明；每次完整上报会替换该设备之前的授权。范围 v2 对象 ID 使用 UTF-8 十六进制编码扩展名和路径，并包含范围 ID。账户会话通过 `GET /api/v1/extensions/inventory` 查看各桌面的已安装扩展，通过 `GET /api/v1/auth/extensions/data` 查看已同步扩展数据；网页端没有安装或卸载扩展的接口。Core 只调用已安装且兼容的扩展适配；未知扩展或缺少已批准目标范围时会保留为待处理状态，并在 Core 启动后重试。应用回执按设备、目标、对象和版本保存。表情包按组校验和替换，Core 通过已安装的表情管理扩展提供图片数据。Core 机器应用和采集数据需要服务令牌，网页代理会拒绝这些调用。

表情包管理器将每个资源包的清单、来源记录和图片作为一个版本发布。Core 会校验所有文件后再替换已安装资源包目录，并在应用后刷新分类列表。网页端修改或删除表情包资源会进入相同的资源包组变更流。发生版本冲突时保留两侧分支；传输中断时继续使用原有资源包。

## 运行

使用 Node.js 24 或 Docker Compose。先在仓库根目录运行 `pnpm run build:cortico`，再在 `sync-server/` 运行 `node password-hash.mjs` 生成密码哈希，并配置账户邮箱、密码哈希和快照加密密钥：

```sh
cd sync-server
printf 'SYNC_OWNER_EMAIL=%s\nSYNC_OWNER_PASSWORD_HASH=%s\nSYNC_ENCRYPTION_KEY=%s\n' 'owner@example.test' '粘贴生成的 scrypt 哈希' "$(openssl rand -base64 32)" > .env
chmod 600 .env
mkdir -p data
sudo chown -R 1000:1000 data
chmod 700 data
docker compose up -d --build
```

Compose 会启动仅位于内部网络的 Core，以及作为唯一外部入口的同步服务。Core 和网页控制台使用的模型配置、对话等数据保存在 `core-data/`；加密快照数据库保存在 `data/`。在前面配置 HTTPS 反向代理，外部只开放同步服务的 `127.0.0.1:8791`。`.env`、`core-data/`、`data/` 和备份都不应提交到版本控制。

若 HTTPS 代理运行在另一个 Docker Compose 项目中，将 `SYNC_DOCKER_NETWORK` 设为代理所在网络名称，并将 `SYNC_DOCKER_NETWORK_EXTERNAL=true`、`SYNC_DOCKER_SERVICE_ALIAS` 设为代理使用的服务名。默认网络由当前 Compose 项目创建。

容器启动时将 `.env` 中的邮箱和密码哈希应用到唯一账户。修改密码哈希或邮箱并重启容器会使已有网页登录会话失效。

根路径提供 Coopanion 控制台。使用配置的邮箱和密码登录后，网页控制台通过带会话和 CSRF 校验的代理访问服务器 Core 的 HTTP API 与 WebSocket。Core 不发布主机端口。旧版快照和冲突管理页面位于 `/manage`。

「开始」页只有在 `/downloads/manifest.json` 与安装包的大小和 SHA-256 一致时才显示 Windows 下载按钮。通过校验的 `v<版本>-share.<序号>` Windows x64 Release 会原子替换服务器下载文件；上一版安装包和清单保留在 `downloads/.previous/`。只有已登录账户可以下载安装包。

## 连接桌面端

当前测试服务地址为 [`https://desk-share.axxdww.top`](https://desk-share.axxdww.top)。先登录网页，在「设备」页面生成连接码，再在 Coopanion 设置窗口打开「设备与同步」，填写服务器地址、连接码和本机设备名称。连接码 10 分钟后过期，并且只能配对一台设备。桌面端使用 Electron `safeStorage` 保存设备凭据。

配对后，桌面端先加密保存凭据，再通过设备认证请求验证凭据。验证成功后才显示已连接。验证失败时，设置页显示待验证状态，可使用已保存的凭据重试，不需要重新生成连接码；待验证设备 10 分钟后过期。账户页显示待验证、已授权或已撤销，以及最近认证时间。这些状态不表示设备当前在线。旧版桌面端会在首次有效认证请求后获得授权。

桌面端连接后会在 Core 启动后开始同步，并定期检查服务器；断网时本地变更留在加密队列中，网络恢复后重试。设置页的「立即同步」可主动触发一次同步。整库快照仍通过「同步到服务器」发布，并在另一台电脑上使用「恢复服务器数据」恢复；旧数据目录会保留在旁边的备份目录中。

如果多台电脑在同一个版本上分别修改，或检查后服务器又收到新版本，上传会产生冲突分支。请在网页管理页比较并确认合并；合并后，各电脑再检查服务器并恢复合并版本。

每台电脑需单独连接并注册为一个设备。桌面端发布程序包时使用相同的包校验；服务器拒绝 `link:` 和 `file:` 依赖。网页会话不能发布或撤回程序包、修改设备安装策略或安装扩展。设备会自动下载共享版本，启用状态保留在本机。只有已批准的数据路径会进入共享变更日志，认证、令牌、会话、缓存和临时文件始终被拒绝。

邮件提醒可选。启用时，在 `.env` 中添加 SMTP over TLS 地址、发件地址和收件地址：

```dotenv
SYNC_SMTP_URL=smtps://user:password@mail.example.test:465
SYNC_SMTP_FROM=sync@example.test
SYNC_NOTIFY_EMAIL=owner@example.test
```

SMTP URL 中的用户名和密码按 URL 规则编码。三项必须同时配置；留空时页面仍显示冲突，邮件状态标为未配置。未处理冲突的通知任务保存在 SQLite；发送失败后按 1、5、30、120 分钟重试，之后每 6 小时重试。管理页可手动重试。通知邮件包含冲突 ID、分支设备名和时间，不包含快照内容。SMTP 服务接受邮件后连接中断时，重试可能产生重复邮件。更新配置后重建容器：`docker compose up -d --build`。

## API

通过 `GET /healthz` 检查服务。网页通过 `POST /api/v1/auth/session` 使用 `{ "email", "password" }` 登录。登录后通过带 CSRF 校验的 `POST /api/v1/auth/pairing-codes` 生成一次性连接码。桌面端通过 `POST /api/v1/devices/pair` 提交 `{ "code", "label" }`，服务器仅在配对时返回设备凭据。`GET /api/v1/auth/devices` 列出当前账户设备，`DELETE /api/v1/auth/devices/<device-id>` 撤销设备。

服务不开放公开注册。登录失败按来源地址限流。账户数据库只保存密码哈希，不保存明文密码。

已登录账户可通过 `GET /api/v1/auth/data/snapshots?deviceId=<device-id>&cursor=<cursor>&limit=<count>` 列出设备快照版本，并通过 `GET /api/v1/auth/data/snapshots/<revision>/entries?cursor=<cursor>&limit=<count>` 分页读取某个版本的清单。响应只包含元数据；旧版本会在首次读取时建立索引。内容预览和二进制下载使用单独接口。

账户网页和桌面设置页通过 `GET /api/v1/auth/data/history` 分页读取同步历史，可按设备、事件状态、对象类型、上传或下载方向、单项状态、时间范围和对象路径关键词筛选。`POST /api/v1/auth/data/preview` 默认对文本和 JSON 中疑似密钥脱敏；用户确认后可查看原文。`POST /api/v1/auth/data/download` 返回原始字节。查看原文和下载都会生成访问审计记录。二进制快照条目需下载查看。读取快照清单时会为旧版本建立索引；历史功能启用前导入的事件状态为 `unknown`，旧对象载荷不可预览。

设备凭据可访问 `GET /api/v1/snapshots/latest`、`GET /api/v1/snapshots/<revision>` 和 `POST /api/v1/snapshots`。上传 gzip 快照字节时设置 `Content-Type: application/vnd.coopanion.snapshot+gzip`、基础版本 `If-Match`（首次使用 `none`，之后使用当前版本 ID），并为重试复用同一个 `Idempotency-Key`。版本信息包含 `formatVersion`、明文 SHA-256 和字节数。新版本返回 `201`；相同请求重试返回同一版本和 `200`；基础版本过期或同一请求键对应不同内容时返回 `409`。

设备凭据还可使用 `POST /api/v1/changes` 追加共享对象版本，使用 `GET /api/v1/changes?after=<cursor>&limit=<count>` 分页读取，并在本地应用成功后调用 `POST /api/v1/changes/ack` 确认游标。每次追加都携带基础版本、稳定操作 ID 和载荷 SHA-256。并发修改会以 `409` 保留为冲突分支，不移动已接受版本；同一操作重试不会产生重复版本。`device-config` 对象只允许所属设备写入，并且不会分发到其他设备。载荷使用服务器密钥加密保存。

变更日志与手动快照并行存在。桌面端从 `home/companion/workspace` 读取 Memory，从 `home/companion/data/runs/*/transcript.jsonl` 读取对话记录；共享配置仅包含 `displayName`、`companion.language` 和 `companion.contextRing`。Provider/API Key、World 配置和扩展启用状态保留在设备本地。Memory、对话记录和白名单配置的改动通过加密本地队列追加到变更日志；冲突对象会单独暂停，其他对象继续同步。登录网页的「冲突」页面可查看分支并选择或编辑 JSON 结果提交，服务器保留原始分支；过期版本会要求重新读取后提交。冲突通知邮件只包含摘要，不包含对象正文。

旧版单请求快照上传上限为 768 MiB。桌面端可续传上传使用 8 MiB 分块，接口为 `POST /api/v1/snapshot-uploads`、`PUT /api/v1/snapshot-uploads/<id>/chunks/<index>` 和 `POST /api/v1/snapshot-uploads/<id>/finish`。新快照由有大小上限的清单和流式文件数据组成，文件与数据总量由服务器剩余磁盘空间和安全预留控制，最多支持 50,000 个条目。服务器为活动会话预留空间，未完成的分块不会替换当前版本；会话 24 小时无活动后清理。对象使用 AES-256-GCM 加密，版本信息保存在 SQLite。加密密钥不会与归档一起保存；密钥丢失后无法读取已有快照。服务端可以解密快照，因此这不是端到端加密。

管理页面访问 `/`。管理 API 需要网页登录会话；浏览器会话不替代设备令牌。冲突合并会检查所依据的最新版本，期间版本变化时拒绝发布。

## 备份

服务会在 `/backups` 创建加密的不可变备份。默认每天在 `Asia/Shanghai` 03:00 执行，保留 30 天。网页的「备份与迁移」页可以修改时区、时间和 1 至 3650 天的保留期，也可以立即备份、校验字节、重试失败任务和删除已保留备份。远端上传失败时，本地已通过校验的备份仍会保留。

配置四项必填 S3 变量后启用远端备份；`PREFIX` 和 `REGION` 可选。四项必填值都留空时只保存本地备份，部分填写会阻止服务启动：

```dotenv
SYNC_BACKUP_S3_ENDPOINT=https://objects.example.test
SYNC_BACKUP_S3_BUCKET=coopanion-backups
SYNC_BACKUP_S3_PREFIX=account/one
SYNC_BACKUP_S3_REGION=us-east-1
SYNC_BACKUP_S3_ACCESS_KEY=...
SYNC_BACKUP_S3_SECRET_KEY=...
```

文件和清单使用服务加密密钥进行 AES-256-GCM 加密。密钥丢失后无法读取备份。恢复前服务会生成保护备份、校验选中的备份，并在存在时原子切换 `data/`、`core-data/`、`extensions/` 和 `downloads/`。只应在服务停止时运行 `node sync-server/restore-backup.mjs <备份 ID>`；数据目录锁会阻止并发服务写入。

远程设备页可查看授权记录并撤销授权。桌面端心跳与请求处理尚未接入 Cortico CUA 接口，因此设备在线状态和远程操作执行暂不可用。

另存独立副本时，先停止服务再复制 `data/` 和 `backups/`。SQLite 数据库、可能存在的 WAL 文件、加密 `objects/`、备份目录和加密密钥必须一并保存。服务器历史版本不能替代服务器备份。
