<!-- Owner: src/definition.ts (WorldDefinition), src/world.ts, src/ENV_PROMPT.md, src/ENV_PROMPT.en.md, src/webui/client.ts, src/meme-install.ts, src/sync-data.ts -->

# 表情包管理器

表情包管理器是一个 Cortico World 扩展，可从社区索引安装图片资源包，并通过 `meme_show` 将本地图片作为附件返回。

## 安装

Coopanion 内置表情包管理器，默认关闭。在设置中启用表情包管理器 World 后即可打开其页面。

未内置此 World 的 Cortico 部署可从「World 扩展」市场安装已发布的 `cortico-world-meme-manager`。从本机目录安装时，先在扩展包目录运行 `corepack pnpm build`，再在扩展页面选择该目录。安装扩展后重启 Core，再启用表情包管理器 World。

打开表情包管理器 World 页面后，可在「资源市场」安装资源包，并在「已安装表情」查看本机图库。选择资源包后，页面只显示该包自己的分类和图片。选择图片可查看大图、文件名、资源包、分类、来源与许可。市场和本机图库分别加载；市场不可用时，已安装图库仍可查看。浏览图库不会调用桌宠显示工具。

已安装分类以 `<packId>/<categoryKey>` 形式提供给 Coo。请求的分类不可用时，`meme_show` 会列出可用分类引用；没有可用分类时也会说明。

`meme_show` 返回图片附件。Coo 将包含 `log:` 或 `mem:` 前缀的完整句柄传给 Desktop Pet World 的 `pet_show_meme`，即可在头旁显示图片四秒。环境提示词允许在同一条响应中调用 `pet_say`，并要求 Coo 在文字回复准备就绪后直接发送，无需等待表情选择。

环境提示词提供中英文版本。

## 数据与许可

资源包保存在运行 Core 的主机上，路径为 `dataDir/meme-manager/packs/`。已安装的资源包可离线使用。扩展代码使用 MIT 许可；每个图片资源包各自声明许可，并显示在市场和已安装列表中。

市场显示资源包说明、维护者、GitHub 来源和声明许可；图库显示所选资源包的来源与声明许可。

批准扩展数据同步后，每个资源包连同清单、来源和图片作为一个版本传输。所有文件校验完成后才会替换已安装资源包；Core 随后刷新分类列表。
