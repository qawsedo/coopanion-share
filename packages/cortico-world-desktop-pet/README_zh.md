<!-- Owner: src/proactive-chat.ts, src/webui/proactive-chat.ts, package.json, src/config.ts, src/world.ts, src/tools.ts, web/kit/body.js, web/pet-app.js, host/display-neighbor.cjs, host/electron-main.cjs, host/preload.cjs -->

## 主动聊天

主动聊天默认启用。在「**习惯 → 主动聊天**」中设置随机间隔（默认 90–360 分钟）、未回应上限（默认 4 次；0 表示不限制）和开场提示词，查看下次触发时间及次数，或立即触发、暂停和恢复。首次启用后，桌宠页面连接即可投递开场机会。Coo 使用现有 Persona 和 Memory，也可以选择不说话。成功发出的开场气泡或提问才计数，同一轮多次发言只计一次。打字、语音、回答或触摸会清零次数并重新计时；达到上限后等待输入或提高上限。重启会恢复次数并重新随机等待；手动暂停只在本次运行有效。

每次开场机会投递为 `desktop-pet.proactive` 事件。World 根据带有关联游标的 `desktop-pet.self` 记录和后续输入恢复未回应次数。配置位于 `worlds.desktop-pet.proactiveChat`；`proactive-chat` 面板通过 World 面板契约提供 `state`、`triggerNow`、`pause` 和 `resume`，并通过 `world:desktop-pet:proactive-chat` ConfigGroup 保存配置。

# 桌宠跨屏漫游

`worlds.desktop-pet.window.roamAcrossDisplays` 默认开启。Coo 自主漫游到显示器边缘时，会移动到共享该边缘的相邻显示器，并继续行走。显示器之间有空隙时不会跨越。关闭配置后，Coo 仍会在当前显示器内漫游。

贴底形象跨屏后站在目标屏幕底边；可自由站位的形象保持映射后的高度继续水平行走。

拖动 Coo 到另一块显示器时，窗口跟随光标移动；松开后 Coo 在目标显示器落下。显示器被拔掉时，窗口回到主显示器。

`pet_show_meme` 接收带有 `log:` 或 `mem:` 前缀的完整图片附件句柄，图片显示四秒；同一响应可继续调用 `pet_say` 显示文字。
