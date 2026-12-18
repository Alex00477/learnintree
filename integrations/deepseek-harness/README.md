# DeepSeek Harness 本地模型桥接

这个插件只开放 Harness 的 **LLM 服务**。Learning Harness 仍使用自己的教学提示、计划、练习、工具执行与消息存储；不会在 Harness 里另起开发 Agent，也不会把不同学习分支的记录串在一起。

## 接入

1. 在 DeepSeek Harness 的插件管理中添加本地包，指向本目录 `integrations/deepseek-harness`（包名 `learnharness-dsh-bridge`）。
2. 在 Harness 的全局插件列表启用它，使它能访问 `llm` 服务；使用本机现有的 Harness 登录/模型配置。
3. 保持 Harness 运行。在 Learning Harness 的 Settings → Keys → Blueprint connections 中刷新；然后在原有模型选择器里选择 `deepseek-harness` 下的模型。

如果宿主的插件管理只接受包名，可先在其 profile 中将本目录作为本地 `file:` 包加入依赖，再添加 `learnharness-dsh-bridge` 插件条目。不要直接覆盖 profile 的整个配置文件。

## 安全与边界

- 随机端口，仅监听 `127.0.0.1`；每次启用生成新令牌，拒绝浏览器跨源请求。
- 连接文件默认在 `~/.learnharness/deepseek-harness.json`；令牌仅供两个本地进程使用，不进入网页、模型列表、仓库或聊天记录。双方可通过 `LEARNHARNESS_DSH_BRIDGE_FILE` 使用同一个自定义路径。
- 插件停用会中止调用、关端口并移除自己发布的连接文件。
- 支持文本、流式回答、思考和工具调用；工具在 Learning Harness 执行。**当前桥接不接收图片**，有图片的对话请继续选用原有视觉 API 模型。
- 未报告的价格/容量在界面中保持未知；内部保守的上下文预算不是供应商规格。
- 这个集成按 DSH `0.2.1-rc.2` 的公开 LLM 接口实现。尚未经过实机连接验证，不会自动改动你的 Harness profile。
