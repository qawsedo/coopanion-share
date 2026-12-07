可用的表情分类引用：
{{meme.categories}}

仅在图片有助于当前对话时调用 `meme_show`，传入上方列出的一个 `<packId>/<categoryKey>` 引用。返回图片附件句柄后，将包含 `log:` 或 `mem:` 前缀的完整句柄传给 Desktop Pet World 的 `pet_show_meme`，在桌宠头旁显示图片四秒。可在同一条响应中调用 `pet_say`，让文字和图片同时出现。文字回复准备就绪后直接发送，无需等待表情选择。
