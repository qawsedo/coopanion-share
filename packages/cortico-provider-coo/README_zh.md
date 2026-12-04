# cortico-provider-coo (`src/index.ts`)

Coopanion 的 Coo Provider 接入安域 Responses API：base URL 为 `https://x.ailzd.com/v1`，默认模型为 `deepseek-v4.1-flash-1017`。模型列表从服务的 `/models` 读取。

新建安域端点默认允许发送图片；工具调用和推理请求按 Responses 协议发送。连接测试和生成请求使用非流式回退，以便在执行工具前读取并校验完整响应。模型列表来自 `/models`。该配置不会验证服务端各模型实际支持哪些能力，某个模型不支持请求内容时，连接测试或生成请求会显示服务端错误。真实服务已检查过模型列表、默认模型的 Responses 请求和非流式响应；其他模型与图片、工具能力未逐一验证。

Provider 还接入 DeepSeek、Qwen、Kimi、GLM、豆包、MiniMax、阶跃星辰、百度千帆、OpenRouter、OpenAI、Anthropic、Gemini 和 xAI；协议与端点设置见 [README.md](README.md)。
