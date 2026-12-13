# dsh-cc-use-provider

DeepSeek Harness（DSH）极简多协议 Provider 插件：专为单网关多协议出口（如 `cc-use`、`opencode-go` 中转）设计，支持**同一 Provider 下按模型独立指定线协议**，以及 **`opencode-go` / 会话请求头透传**。

## 核心能力

- **按模型选择线协议**：同一 Provider 下不同模型可独立配置 `openai-responses`、`openai-completions`、`anthropic-messages` 或 `google-generative-ai`，并自动补齐 `/v1` 或 `/v1beta`；
- **适配 `opencode-go` 与会话头**：
  - 单个 Provider 开启 `opencodeHeaders: true`，自动为每次推理注入 `x-opencode-session`（动态会话 ID）与 `x-opencode-client`（未手动覆盖时默认为 `deepseek-harness`）；
  - 全局 `sessionHeader` 支持 `headerNames` 数组（默认同时透传 `x-session-id` 与 `x-opencode-session`）和 `staticHeaders`，并向后兼容旧版 `headerName`；
- **抗升级极简架构**：无自定义前端与 discovery 路由，通过 `engines.dsh: ">=0.2.2 <1.0.0"` 与动态读取官方 `Config` 默认值，避免 DSH 升级时因内部字段新增而失效。

## 本地挂载与配置示例

1. 在 `~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 与 `dependencies` 中挂载本仓库：

```json
"dsh-cc-use-provider": "link:/Users/dongzhan/Desktop/mipawn/dsh-cc-use-provider"
```

2. 在 `~/.dsh/profiles/desktop/cordis.patch.yml` 中配置多协议 Provider（例如对接 `cc-use` 或 `opencode-go` 代理）：

```yaml
- id: llm-cc-use
  name: dsh-cc-use-provider
  config:
    providers:
      opencode-go-proxy:
        displayName: OpenCode Go (Proxy)
        apiKeyEnv: OPENCODE_GO_API_KEY
        baseURL: http://127.0.0.1:12345
        opencodeHeaders: true
        compat:
          supportsStore: false
        models:
          - id: claude-sonnet-4-6
            name: Claude Sonnet 4.6
            api: anthropic-messages
            contextWindow: 1000000
            maxTokens: 64000
            input: [text, image]
            reasoningEfforts:
              off: null
              low: low
              high: high
              max: max
          - id: gpt-5
            name: GPT-5
            api: openai-responses
            contextWindow: 400000
            maxTokens: 128000
          - id: gemini-2.5-pro
            name: Gemini 2.5 Pro
            api: google-generative-ai
            contextWindow: 1048576
            maxTokens: 65536
    sessionHeader:
      enabled: true
      headerNames:
        - x-session-id
        - x-opencode-session
      staticHeaders: {}
      overwrite: false
      scope: all
      providers: []
```

> 路由注册名为 `cc-use:<id>`（如上例为 `cc-use:opencode-go-proxy`），不与内置 `opencode-go` 冲突。密钥通过 DSH 设置页或 `~/.dsh/.credentials.yaml` 中的 `OPENCODE_GO_API_KEY` 提供。

## 测试

```sh
pnpm test
```
