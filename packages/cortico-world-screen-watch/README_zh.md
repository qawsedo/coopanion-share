<!-- Owner: package.json, describe.json, src/index.ts, src/config.ts, src/definition.ts, src/world.ts, src/summary.ts, src/frame-selection.ts, host/watch-screens.ps1, src/model-text.ts, src/ENV_PROMPT.md, src/i18n/index.ts, src/i18n/types.ts, src/i18n/de.ts, src/i18n/en.ts, src/i18n/es-419.ts, src/i18n/fr.ts, src/i18n/it.ts, src/i18n/ja.ts, src/i18n/ko.ts, src/i18n/pt-BR.ts, src/i18n/ru.ts, src/i18n/zh-Hant.ts, src/i18n/zh.ts -->

# 屏幕观察

屏幕观察是一个适用于 Windows 的 World 扩展，可观察所有已连接的显示器。扩展和持续观察默认关闭；启用扩展后，还需在配置中开启持续观察才会开始采集。

默认每 2 秒本地采样一次，每 60 秒汇总，每块显示器每批包含 3 帧。单帧采样保存在本机，不调用模型；每批结束时发送一条 `screen-watch.activity` 事件，每块显示器附一张带标签的联系图。批次图像会消耗模型用量，随显示器数量和每屏帧数增加。

修改采集配置后，在下一批开始时生效。关闭持续观察会停止 worker 并清理临时采集文件。显示器布局变化会丢弃未完成批次；单块显示器采集失败时，事件仍会保留其他显示器的图像。

在 Coopanion 的「扩展」页选择本扩展目录进行安装。本扩展不会随 Coopanion 一起打包。
