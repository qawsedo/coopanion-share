<!-- Owner: .github/workflows/ci.yml, .github/workflows/release.yml, app/updater.cjs, app/main.cjs, electron-builder.yml, scripts/deploy-sync-production.ps1, sync-server/server.mjs. -->
<!-- Owner: .github/workflows/ci.yml, .github/workflows/deploy.yml, .github/workflows/release.yml, .github/workflows/upstream-sync.yml, app/updater.cjs, console/features/release.ts. -->
# Coopanion 更新与网页发布设计

## 目标

使用 `qawsedo/coopanion-share` 作为桌面端唯一更新源。官方 Coopanion 的代码通过同步 PR 合入该仓库；网页服务随 `main` 的已验证提交部署，Windows x64 安装包只随正式版本发布。

GitHub Release 和网页下载必须提供同一份经过校验的安装包。桌面更新检查、网页版本提示和下载清单都以自有仓库的正式 Release 为准。

## 仓库与更新来源

自有 GitHub 仓库保持公开，使已安装桌面端可以匿名读取 Release 元数据和安装包。`qawsedo/coopanion-share` 是发布仓库；`Pal-AI-Lab/Coopanion` 保留为只读上游代码来源，不再作为桌面端更新源。

桌面端的 electron-updater、设置页版本检查和 Release 链接都使用自有仓库。更新器显式接收 `share` 预发布；设置页从自有仓库的 Release 列表筛选该通道，不依赖 GitHub 的稳定版 latest 查询。更新包保留 Coopanion 的应用身份，使现有应用数据继续留在原位置。

## 官方代码同步

官方发布后，GitHub Actions 获取对应的官方版本，在自有仓库创建同步分支和 Pull Request。Pull Request 运行完整 CI。只有检查通过且经人工审核合并后，官方代码才进入自有 `main` 并部署到服务器。

同一文件无重叠的修改由 Git 合并。若官方和自有改动触及同一段代码，冲突必须在 Pull Request 中解决；冲突或检查失败时不合并、不部署、不发布桌面版本。

## 版本

自有桌面版本以已合入的官方版本为基准，追加 `share` 预发布标识和递增序号：

- 官方 `0.2.27` 对应自有版本 `0.2.27-share.1`、`0.2.27-share.2`。
- 官方 `0.2.28` 合入后，对应自有版本 `0.2.28-share.1`。

版本号、Release 标签、更新清单和发行说明必须一致。发行说明放在 `docs/releases/<tag>.md`，包含简体中文和英文。自有版本只与自有更新源比较；桌面端不并行轮询官方仓库。

当前官方 `0.2.27` 安装版高于 `0.2.27-share.1` 的 SemVer 优先级。用户从官方更新源切换到自有更新源时，首次安装必须从网页下载自有安装包；此后由自有仓库提供更新。

## `main` 部署

每次推送到自有 `main` 后运行仓库 CI。所有检查通过后，部署该提交对应的同步服务和服务器 Core，再执行 HTTPS 健康检查和登录页面冒烟测试。

`main` 部署只更新网页服务和 Core，不更换桌面安装包或网页下载文件。部署使用 GitHub Actions Secrets 中的 SSH 凭据，不把服务器凭据写入仓库、构建产物或日志。失败时保留上一版运行镜像和数据卷。

## 桌面发布与网页下载

正式版本标签（例如 `v0.2.27-share.1`）触发 Windows x64 安装包构建。发布流程运行相关测试，验证安装包架构、版本、文件大小和 SHA-256，并执行安装启动检查。

通过校验后，流程先在自有 GitHub 创建草稿预发布 Release，再把安装包和 electron-updater 清单上传到草稿，并把相同字节的安装包与下载清单传到服务器。网页下载接口继续要求登录；页面仅在清单、大小和哈希一致时提供下载。

服务器先将新文件写入暂存路径并校验哈希，再原子替换当前安装包和清单，同时保留上一版。替换后运行服务健康检查和下载接口检查。全部检查通过后才发布 GitHub Release 并标为自有通道最新版本。失败时恢复旧清单和安装包，草稿保持未发布，桌面更新器不会发现它。

## 验收

- 自有 `main` 提交只有在完整 CI 通过后才部署到服务器。
- 上游同步自动创建 PR；冲突和 CI 失败阻止合并流程及生产部署。
- 自有桌面包只查询 `qawsedo/coopanion-share` 的 Release。
- 正式标签产生的更新清单、GitHub 安装包和网页登录下载的安装包版本、长度及 SHA-256 一致。
- 更新安装后保留桌面端已有用户数据。
- GitHub 发布或服务器下载部署失败时，桌面端仍能读取当前已发布版本，服务器可恢复上一版下载文件。

## 范围

本阶段只发布 Windows x64 桌面安装包。Windows ARM64、macOS、Linux 和便携版是否纳入自有发布流程，另行设计。数据同步协议、服务器账户认证和扩展同步不因更新仓库切换而改变。
