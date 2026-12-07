<!-- Owner: package.json, src/config.ts, src/world.ts, src/tools.ts, web/kit/body.js, web/pet-app.js, host/display-neighbor.cjs, host/electron-main.cjs, host/preload.cjs -->
# 桌宠跨屏漫游

`worlds.desktop-pet.window.roamAcrossDisplays` 默认开启。Coo 自主漫游到显示器边缘时，会移动到共享该边缘的相邻显示器，并继续行走。显示器之间有空隙时不会跨越。关闭配置后，Coo 仍会在当前显示器内漫游。

贴底形象跨屏后站在目标屏幕底边；可自由站位的形象保持映射后的高度继续水平行走。

拖动 Coo 到另一块显示器时，窗口跟随光标移动；松开后 Coo 在目标显示器落下。显示器被拔掉时，窗口回到主显示器。

`pet_show_meme` 接收带有 `log:` 或 `mem:` 前缀的完整图片附件句柄，图片显示四秒；同一响应可继续调用 `pet_say` 显示文字。
