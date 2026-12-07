# dsh-cc-use-provider

DeepSeek Harness（DSH）自定义多协议 Provider 插件，专为对接 `cc-use` 单网关多协议出口设计，并集成会话请求头透传（原 `dsh-session-header`）。

## 核心能力

- **按模型选择协议**：同一 Provider 下不同模型可独立配置 `openai-responses`、`openai-completions`、`anthropic-messages` 或 `google-generative-ai`；
- **命名空间路由隔离**：简洁的 Provider ID（如 `opencode-go`、`deepseek`）在 DSH 内部自动以 `cc-use:<id>` 注册，不与官方内置 40+ 路由冲突，插件内唯一即可；模型 ID 按 Provider 内唯一校验；
- **直连 `cc-use` `/v1/models`**：在设置页一键「测试并拉取模型」，直接读取 `cc-use` 返回的 `api`、上下文窗口、最大输出、图片支持与思考档位并增量合入，运行时零 `models.dev` 外部依赖；
- **内置会话头透传**：通过 `llm-pi-ai/request-headers` 默认注入 `x-session-id`（支持作用范围切换：`all` / `plugin-only` / `custom`）。

## 本地开发挂载（DSH Desktop Profile）

在 `~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 与 `dependencies` 中加入：

```json
"dsh-cc-use-provider": "link:/Users/dongzhan/Desktop/mipawn/dsh-cc-use-provider"
```

在设置页面打开 **CC Use 网关** 即可添加 Provider、保存 Key 到 `~/.dsh/.credentials.yaml` 并测试拉取模型。

## 测试

```sh
pnpm test
```
