<!-- Owner: src/definition.ts (WorldDefinition) -->

# 表情包管理器

表情包管理器是一个 Cortico World 扩展，可从社区索引安装图片资源包，并通过 `meme_show` 将本地图片作为附件返回。

## 安装

先将 Coopanion 更新到支持桌宠显示图片的版本，再从「World 扩展」市场安装 `cortico-world-meme-manager`。从本机目录安装时，先在扩展包目录运行 `corepack pnpm build`，再在扩展页面选择该目录。安装扩展后重启 Core，再启用表情包管理器 World。

打开表情包管理器 World 页面安装资源包。已安装分类以 `<packId>/<categoryKey>` 形式提供给 Coo。`meme_show` 返回图片附件；Coo 可将附件句柄传给 Desktop Pet World 的 `pet_show_meme` 显示图片。

## 数据与许可

资源包保存在运行 Core 的主机上，路径为 `dataDir/meme-manager/packs/`。已安装的资源包可离线使用。扩展代码使用 MIT 许可；每个图片资源包各自声明许可，并显示在市场和已安装列表中。

面板显示资源包说明、维护者、GitHub 来源和声明许可，不提供修改资源包内容的功能。
