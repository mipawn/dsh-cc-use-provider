/**
 * Client half (Web Settings UI) for `dsh-cc-use-provider`.
 *
 * Registers a native-styled `settings.section` ("CC Use 网关" / "CC Use Gateways")
 * matching DSH's `Settings -> Models` design language (`--dsw-alias-*` tokens),
 * adding per-model wire protocol selection, one-click model discovery from
 * `cc-use /v1/models`, and integrated Session Header configuration.
 *
 * @module dsh-cc-use-provider/client
 */

window.__ModuleLoader__.load({
  id: "dsh-cc-use-provider",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    var React = require("react");
    var h = React.createElement;

    var NS = "llm-cc-use";
    var DISCOVER_ROUTE = "/api/dsh-cc-use-provider/discover";
    var DISCOVER_HEADER = "x-dsh-cc-use-discover";
    var STYLE_ID = "dsh-cc-use-provider-styles";
    var CREDENTIAL_DESCRIBE_BATCH = 64;
    var PROVIDER_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
    var HEADER_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
    var RESERVED_HEADERS = {
      authorization: true,
      "x-api-key": true,
      "x-goog-api-key": true,
      "proxy-authorization": true,
      host: true,
      "content-length": true,
      "content-type": true,
      cookie: true,
      connection: true,
      "transfer-encoding": true,
      upgrade: true,
    };

    var SUPPORTED_APIS = [
      "openai-responses",
      "openai-completions",
      "anthropic-messages",
      "google-generative-ai",
    ];
    var REASONING_EFFORT_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"];
    var ALL_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

    var rowSeq = 0;
    function nextRowKey() {
      rowSeq += 1;
      return "model-row-" + rowSeq;
    }

    var ZH = typeof navigator !== "undefined" && navigator.language && navigator.language.toLowerCase().startsWith("zh");
    var T = ZH ? {
      nav: "CC Use 网关",
      title: "CC Use 多协议网关",
      intro: "在同一个 Provider 下为每个模型单独指定线协议，并可直接从 cc-use /v1/models 一键同步元数据。",
      addProvider: "添加 Provider",
      loading: "正在加载配置…",
      emptyProviders: "暂未配置多协议 Provider，点击右上角「添加 Provider」接入你的 cc-use 网关。",
      idLabel: "Provider ID（路由后缀）",
      idPlaceholder: "例如：cc-use、opencode-go、deepseek",
      idHint: "实际注册为 cc-use:<ID>，与 DSH 官方内置同名路由天然隔离；仅需在本插件内保持唯一。",
      idInvalid: "只能以小写字母开头，包含小写字母、数字和连字符（-）",
      idDuplicate: "当前插件中已存在该 Provider ID",
      idExternalConflict: "该路由 cc-use:<id> 已被其他插件占用",
      displayName: "显示名称",
      displayNamePlaceholder: "例如：CC Use 主网关",
      baseURL: "网关地址（Base URL）",
      baseURLPlaceholder: "http://127.0.0.1:12345",
      baseURLHint: "填写 cc-use 网关出口根地址即可，系统会按每个模型的协议自动补齐 /v1 或 /v1beta。",
      urlInvalid: "必须填写完整的 http:// 或 https:// 地址",
      apiKey: "API 密钥",
      apiKeyPlaceholder: "粘贴网关局部 Key 或上游密钥",
      apiKeyKeepPlaceholder: "留空保持已存密钥不变；填写新值将更新凭证库",
      apiKeyEnvLabel: "凭证引用：",
      credConfigured: "已配置密钥",
      credMissing: "未配置密钥",
      credDescribeFail: "读取凭证状态失败：",
      defaultApi: "默认兜底协议",
      noStore: "不发送 OpenAI store 参数",
      noStoreHint: "部分聚合网关转发 Claude 等模型时，如果请求带 store 参数会报错，建议保持勾选或按需开启。",
      modelsTitle: "模型列表",
      modelsHint: "模型 ID 仅需在当前 Provider 内唯一；不同 Provider 下允许重名。",
      fetchBtn: "测试并拉取模型",
      fetching: "正在拉取…",
      addModel: "手工添加模型",
      mergeNewBtn: function (n) { return "增量加入新模型 (" + n + ")"; },
      addOneBtn: "+ 加入",
      addedTag: "已存在",
      fetchedPreview: function (total, fresh) { return "已连通网关，共返回 " + total + " 个模型（其中 " + fresh + " 个未添加）"; },
      discoverEmpty: "已连通网关，但 /v1/models 未返回模型列表",
      discoverFail: "拉取失败：",
      modelId: "模型 ID",
      modelName: "显示名称",
      modelProtocol: "线协议",
      contextWindow: "上下文窗口",
      maxTokens: "最大输出",
      supportsImage: "支持图片",
      reasoningLabel: "思考档位",
      allowOffEffort: "允许关闭 (off)",
      modelEmpty: "至少保留 1 个模型，或点击上方从 cc-use 网关拉取",
      modelIdRequired: "模型 ID 不能为空",
      modelIdDuplicate: "同一 Provider 内模型 ID 不能重复",
      numInvalid: "上下文和输出上限必须为正整数",
      edit: "编辑",
      collapse: "收起",
      remove: "删除",
      confirmRemoveBtn: "确认删除",
      save: "保存更改",
      saving: "正在保存…",
      create: "创建并生效",
      cancel: "取消",
      savedNotice: "✓ 已保存并热更新路由",
      savedPartialCredFail: "配置已保存，但凭证写入失败：",
      conflictNotice: "配置在别处已被更新，已重新载入最新内容，请检查后再保存。",
      saveFail: "保存失败：",
      readOnlyNotice: "当前配置为只读模式，无法通过页面写入。",
      modelSummary: function (n) { return n + " 个模型"; },
      sessionTitle: "会话请求头透传",
      sessionAdvanced: "高级设置",
      sessionStatusOn: "已开启",
      sessionStatusOff: "已关闭",
      scopeShort: {
        all: "全部路由",
        "plugin-only": "仅本插件",
        custom: "自定义路由",
      },
      sessionIntro: "自动为每次推理请求注入当前会话 ID，配合 cc-use 追踪或会话粘性路由。",
      sessionEnabled: "启用会话头注入",
      sessionHeaderName: "请求头名称",
      sessionHeaderInvalid: "请求头名需为合法 HTTP Token，且不能使用 authorization / x-api-key / x-goog-api-key 等保留头",
      sessionScope: "作用范围",
      scopeAll: "全部路由（含 DSH 官方模型与本插件路由）",
      scopePluginOnly: "仅本插件配置的 cc-use 路由",
      scopeCustom: "自定义路由白名单",
      sessionProviders: "白名单路由（逗号分隔）",
      sessionProvidersPlaceholder: "例如：cc-use:main, deepseek",
      sessionOverwrite: "若请求已携带同名头则覆盖",
      sessionSave: "保存会话头设置",
      apiNames: {
        "openai-responses": "OpenAI Responses (/v1/responses)",
        "openai-completions": "OpenAI Chat (/v1/chat/completions)",
        "anthropic-messages": "Anthropic Messages (/v1/messages)",
        "google-generative-ai": "Google Gemini (/v1beta)",
      },
      apiBadges: {
        "openai-responses": "Responses",
        "openai-completions": "Chat",
        "anthropic-messages": "Anthropic",
        "google-generative-ai": "Gemini",
      },
    } : {
      nav: "CC Use Gateways",
      title: "CC Use Multi-Protocol Gateways",
      intro: "Assign a native wire protocol per model under one provider and sync metadata directly from cc-use /v1/models.",
      addProvider: "Add Provider",
      loading: "Loading settings…",
      emptyProviders: "No multi-protocol providers configured yet. Click \"Add Provider\" to connect your cc-use gateway.",
      idLabel: "Provider ID (route suffix)",
      idPlaceholder: "e.g. cc-use, opencode-go, deepseek",
      idHint: "Registered as cc-use:<id> to stay isolated from built-in DSH routes; only needs to be unique in this plugin.",
      idInvalid: "Must start with a lowercase letter and contain only lowercase letters, digits, or hyphens",
      idDuplicate: "This provider ID already exists in this plugin",
      idExternalConflict: "Route cc-use:<id> is already occupied by another plugin",
      displayName: "Display Name",
      displayNamePlaceholder: "e.g. CC Use Primary",
      baseURL: "Gateway Base URL",
      baseURLPlaceholder: "http://127.0.0.1:12345",
      baseURLHint: "Paste your cc-use gateway outlet URL; /v1 or /v1beta is resolved automatically per model protocol.",
      urlInvalid: "Must be an absolute http:// or https:// URL",
      apiKey: "API Key",
      apiKeyPlaceholder: "Paste gateway local key or upstream key",
      apiKeyKeepPlaceholder: "Leave blank to keep stored key; enter a new value to update credentials",
      apiKeyEnvLabel: "Credential ref: ",
      credConfigured: "Key set",
      credMissing: "Key missing",
      credDescribeFail: "Failed to check credentials: ",
      defaultApi: "Fallback Protocol",
      noStore: "Do not send OpenAI store parameter",
      noStoreHint: "Recommended if upstream gateways reject `store` when routing non-OpenAI models.",
      modelsTitle: "Models",
      modelsHint: "Model IDs must be unique within each provider; different providers may reuse the same model ID.",
      fetchBtn: "Test & Fetch Models",
      fetching: "Fetching…",
      addModel: "Add Model Manually",
      mergeNewBtn: function (n) { return "Add All New (" + n + ")"; },
      addOneBtn: "+ Add",
      addedTag: "Added",
      fetchedPreview: function (total, fresh) { return "Connected — " + total + " models returned (" + fresh + " new)"; },
      discoverEmpty: "Connected, but /v1/models returned no models",
      discoverFail: "Discovery failed: ",
      modelId: "Model ID",
      modelName: "Display Name",
      modelProtocol: "Wire Protocol",
      contextWindow: "Context Window",
      maxTokens: "Max Output",
      supportsImage: "Image Input",
      reasoningLabel: "Reasoning Efforts",
      allowOffEffort: "Allow off",
      modelEmpty: "Add at least one model or fetch from your cc-use gateway above.",
      modelIdRequired: "Model ID is required",
      modelIdDuplicate: "Duplicate model ID within this provider",
      numInvalid: "Context window and max output must be positive integers",
      edit: "Edit",
      collapse: "Collapse",
      remove: "Delete",
      confirmRemoveBtn: "Confirm Delete",
      save: "Save Changes",
      saving: "Saving…",
      create: "Create Provider",
      cancel: "Cancel",
      savedNotice: "✓ Saved and routes refreshed",
      savedPartialCredFail: "Settings saved, but storing credential failed: ",
      conflictNotice: "Settings changed elsewhere. Latest snapshot reloaded — review and save again.",
      saveFail: "Save failed: ",
      readOnlyNotice: "Settings are read-only and cannot be saved from the web UI.",
      modelSummary: function (n) { return n + (n === 1 ? " model" : " models"); },
      sessionTitle: "Session Header Injection",
      sessionAdvanced: "Advanced",
      sessionStatusOn: "Enabled",
      sessionStatusOff: "Disabled",
      scopeShort: {
        all: "All routes",
        "plugin-only": "Plugin only",
        custom: "Custom",
      },
      sessionIntro: "Automatically attach active session ID header on inference requests for cc-use routing and logs.",
      sessionEnabled: "Enable session header injection",
      sessionHeaderName: "Header Name",
      sessionHeaderInvalid: "Must be a valid HTTP header token and not a reserved auth header",
      sessionScope: "Scope",
      scopeAll: "All routes (official llm-pi-ai + this plugin)",
      scopePluginOnly: "Only cc-use providers in this plugin",
      scopeCustom: "Custom route allowlist",
      sessionProviders: "Allowed routes (comma-separated)",
      sessionProvidersPlaceholder: "e.g. cc-use:main, deepseek",
      sessionOverwrite: "Overwrite if request already sets header",
      sessionSave: "Save Session Header",
      apiNames: {
        "openai-responses": "OpenAI Responses (/v1/responses)",
        "openai-completions": "OpenAI Chat (/v1/chat/completions)",
        "anthropic-messages": "Anthropic Messages (/v1/messages)",
        "google-generative-ai": "Google Gemini (/v1beta)",
      },
      apiBadges: {
        "openai-responses": "Responses",
        "openai-completions": "Chat",
        "anthropic-messages": "Anthropic",
        "google-generative-ai": "Gemini",
      },
    };

    var CSS = [
      ".ccup_section{display:flex;flex-direction:column;gap:12px;max-width:760px;color:var(--dsw-alias-label-primary,#1f2328);font-family:inherit;}",
      ".ccup_headRow{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;}",
      ".ccup_title{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary,#1f2328);}",
      ".ccup_intro{margin:4px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary,#656d76);}",
      ".ccup_notice{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label,#9a6700);}",
      ".ccup_saved{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-success-primary,#1a7f37);}",
      ".ccup_error{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#cf222e);}",
      ".ccup_cards{display:flex;flex-direction:column;gap:10px;margin-top:4px;}",
      ".ccup_card{border:0.5px solid var(--dsw-alias-settings-card-stroke,rgba(127,127,127,0.22));background:var(--dsw-alias-settings-card-fill,rgba(127,127,127,0.04));border-radius:var(--dsw-radius-xl,12px);padding:12px 14px;display:flex;flex-direction:column;gap:12px;}",
      ".ccup_cardHead{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}",
      ".ccup_identity{display:flex;align-items:center;gap:8px;min-width:0;flex:1;flex-wrap:wrap;}",
      ".ccup_name{font-size:14px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary,#1f2328);}",
      ".ccup_tag{display:inline-flex;align-items:center;padding:1px 6px;border:0.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,0.28));border-radius:var(--dsw-radius-xs,4px);font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#57606a);}",
      ".ccup_codeTag{font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);}",
      ".ccup_dot{width:8px;height:8px;border-radius:50%;flex:none;}",
      ".ccup_dotOk{background:var(--dsw-alias-state-success-primary,#1a7f37);}",
      ".ccup_dotMissing{background:var(--dsw-alias-state-error-primary,#cf222e);}",
      ".ccup_actions{display:inline-flex;align-items:center;gap:6px;margin-left:auto;}",
      ".ccup_btnPrimary,.ccup_btnSecondary,.ccup_btnDanger,.ccup_btnDangerSolid,.ccup_btnCompact{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;border-radius:var(--dsw-radius-md,8px);font:inherit;cursor:pointer;white-space:nowrap;}",
      ".ccup_btnPrimary{height:34px;padding:0 14px;border:none;font-size:13px;background:var(--dsw-alias-button-primary-fill,#1f6feb);color:var(--dsw-alias-label-primary-foreground,#ffffff);}",
      ".ccup_btnPrimary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#1158c7);}",
      ".ccup_btnSecondary{height:34px;padding:0 12px;border:0.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,0.28));background:transparent;font-size:13px;color:var(--dsw-alias-label-primary,#1f2328);}",
      ".ccup_btnSecondary:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid,rgba(127,127,127,0.1));}",
      ".ccup_btnDanger{height:28px;padding:0 10px;border:none;border-radius:var(--dsw-radius-sm,6px);background:transparent;font-size:12px;color:var(--dsw-alias-state-error-primary,#cf222e);}",
      ".ccup_btnDanger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,rgba(207,34,46,0.1));}",
      ".ccup_btnDangerSolid{height:28px;padding:0 10px;border:none;border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-state-error-primary,#cf222e);font-size:12px;color:#ffffff;}",
      ".ccup_btnCompact{height:28px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,0.28));border-radius:var(--dsw-radius-sm,6px);background:transparent;font-size:12px;color:var(--dsw-alias-label-primary,#1f2328);}",
      ".ccup_btnCompact:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid,rgba(127,127,127,0.1));}",
      ".ccup_btnPrimary:disabled,.ccup_btnSecondary:disabled,.ccup_btnDanger:disabled,.ccup_btnDangerSolid:disabled,.ccup_btnCompact:disabled{opacity:0.45;cursor:default;}",
      ".ccup_editor{border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,0.06));padding:14px 16px;display:flex;flex-direction:column;gap:12px;}",
      ".ccup_grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}",
      "@media (max-width:640px){.ccup_grid2{grid-template-columns:1fr;}}",
      ".ccup_field{display:flex;flex-direction:column;gap:4px;min-width:0;}",
      ".ccup_label{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary,#57606a);}",
      ".ccup_hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#656d76);}",
      ".ccup_input,.ccup_select{box-sizing:border-box;width:100%;height:32px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,0.28));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;}",
      ".ccup_input:focus,.ccup_select:focus{outline:none;border-color:var(--dsw-alias-state-business-primary,#1f6feb);box-shadow:0 0 0 2px rgba(31,111,235,0.18);}",
      ".ccup_checkRow{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer;}",
      ".ccup_modelsBox{display:flex;flex-direction:column;gap:8px;padding-top:6px;border-top:0.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,0.18));}",
      ".ccup_modelsHead{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}",
      ".ccup_modelRow{border:0.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,0.18));background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,0.6));border-radius:var(--dsw-radius-md,8px);padding:10px;display:flex;flex-direction:column;gap:8px;}",
      ".ccup_modelCols{display:grid;grid-template-columns:1.2fr 1.1fr 1.3fr 0.7fr 0.7fr auto;gap:8px;align-items:end;}",
      "@media (max-width:720px){.ccup_modelCols{grid-template-columns:1fr 1fr;}}",
      ".ccup_effortRow{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12px;}",
      ".ccup_effortList{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;}",
      ".ccup_discoverPanel{border:0.5px dashed var(--dsw-alias-border-l3,rgba(127,127,127,0.32));border-radius:var(--dsw-radius-md,8px);padding:10px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,0.45));}",
      ".ccup_discoverList{display:flex;flex-direction:column;gap:6px;max-height:220px;overflow-y:auto;}",
      ".ccup_discoverItem{display:flex;align-items:center;gap:8px;font-size:12px;padding:4px 6px;border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-alias-settings-card-fill,rgba(127,127,127,0.04));}",
      ".ccup_footer{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:4px;}",
      ".ccup_metaMuted{font-size:12px;color:var(--dsw-alias-label-tertiary,#656d76);word-break:break-all;}",
    ].join("\n");

    function injectStyles() {
      if (typeof document === "undefined") return;
      if (document.getElementById(STYLE_ID)) return;
      var style = document.createElement("style");
      style.id = STYLE_ID;
      style.setAttribute("data-plugin", "dsh-cc-use-provider");
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    function deriveKeyEnvName(id) {
      var stem = String(id || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      return stem ? "CC_USE_" + stem + "_API_KEY" : "CC_USE_API_KEY";
    }

    function isValidHttpUrl(value) {
      if (typeof value !== "string" || !value.trim()) return false;
      try {
        var parsed = new URL(value.trim());
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch (e) {
        return false;
      }
    }

    /** Validate provider ID locally within plugin + extreme `cc-use:<id>` collision check. */
    function validateProviderId(id, existingIds, externalOccupiedRoutes) {
      var trimmed = String(id || "").trim();
      if (!PROVIDER_ID_RE.test(trimmed)) return T.idInvalid;
      if (existingIds && existingIds[trimmed]) return T.idDuplicate;
      if (externalOccupiedRoutes && externalOccupiedRoutes["cc-use:" + trimmed]) return T.idExternalConflict;
      return null;
    }

    /** Validate model IDs are non-empty, unique inside one provider, and have positive integer limits. */
    function validateModelsUnique(models) {
      var seen = Object.create(null);
      for (var i = 0; i < models.length; i += 1) {
        var id = String(models[i].id || "").trim();
        if (!id) return T.modelIdRequired;
        if (seen[id]) return T.modelIdDuplicate + ": " + id;
        seen[id] = true;
        var ctxVal = Number(models[i].contextWindow);
        var outVal = Number(models[i].maxTokens);
        if (!Number.isInteger(ctxVal) || ctxVal <= 0 || !Number.isInteger(outVal) || outVal <= 0) {
          return T.numInvalid;
        }
      }
      return null;
    }

    /** Extract active effort levels from either array or dict format into a lowercase list. */
    function effortsToList(raw) {
      if (!raw || raw === false) return [];
      if (Array.isArray(raw)) {
        return raw.filter(function (v) { return ALL_THINKING_LEVELS.indexOf(v) !== -1; });
      }
      if (typeof raw === "object") {
        return ALL_THINKING_LEVELS.filter(function (lvl) { return raw[lvl] !== undefined; });
      }
      return [];
    }

    /**
     * Convert checked reasoning efforts back to the host schema's `reasoningEfforts` dict.
     * `off` is only included when explicitly selected by the user (alongside >=1 non-off level).
     */
    function listToEfforts(list) {
      var cleanNonOff = list.filter(function (v) { return v !== "off" && REASONING_EFFORT_LEVELS.indexOf(v) !== -1; });
      if (cleanNonOff.length === 0) return undefined;
      var out = {};
      if (list.indexOf("off") !== -1) {
        out.off = null;
      }
      for (var i = 0; i < cleanNonOff.length; i += 1) {
        out[cleanNonOff[i]] = cleanNonOff[i];
      }
      return out;
    }

    function normalizeDraftModel(raw, fallbackApi) {
      return {
        _key: (raw && raw._key) || nextRowKey(),
        id: String((raw && raw.id) || ""),
        name: String((raw && raw.name) || (raw && raw.id) || ""),
        api: SUPPORTED_APIS.indexOf(raw && raw.api) !== -1 ? raw.api : (fallbackApi || "openai-responses"),
        contextWindow: raw && raw.contextWindow !== undefined ? String(raw.contextWindow) : "200000",
        maxTokens: raw && raw.maxTokens !== undefined ? String(raw.maxTokens) : "64000",
        supportsImage: Array.isArray(raw && raw.input) ? raw.input.indexOf("image") !== -1 : false,
        efforts: effortsToList(raw && raw.reasoningEfforts),
        extraBaseURL: raw && typeof raw.baseURL === "string" ? raw.baseURL : undefined,
        extraCompat: raw && raw.compat && typeof raw.compat === "object" ? raw.compat : undefined,
      };
    }

    function serializeDraftModels(drafts) {
      return drafts.map(function (item) {
        var entry = {
          id: item.id.trim(),
          name: (item.name || item.id).trim(),
          api: item.api,
          contextWindow: Number(item.contextWindow),
          maxTokens: Number(item.maxTokens),
          input: item.supportsImage ? ["text", "image"] : ["text"],
        };
        if (item.extraBaseURL) entry.baseURL = item.extraBaseURL;
        if (item.extraCompat) entry.compat = item.extraCompat;
        var efforts = listToEfforts(item.efforts || []);
        if (efforts) entry.reasoningEfforts = efforts;
        return entry;
      });
    }

    /**
     * Build the provider config object to persist while preserving any manually
     * authored advanced fields from `initial` that the UI does not expose.
     */
    function buildProviderPayload(initial, edits) {
      var preserved = {};
      if (initial && typeof initial === "object") {
        ["headers", "defaultContextWindow", "defaultMaxTokens", "defaultInput", "streamIdleTimeoutMs", "retryPolicy"].forEach(function (field) {
          if (initial[field] !== undefined) preserved[field] = initial[field];
        });
      }
      var nextCompat = Object.assign({}, (initial && initial.compat) || {});
      if (edits.noStore) {
        nextCompat.supportsStore = false;
      } else {
        delete nextCompat.supportsStore;
      }
      var payload = Object.assign(preserved, {
        displayName: edits.displayName,
        baseURL: edits.baseURL,
        apiKeyEnv: edits.apiKeyEnv,
        defaultApi: edits.defaultApi,
        models: edits.models,
      });
      if (Object.keys(nextCompat).length > 0) {
        payload.compat = nextCompat;
      }
      return payload;
    }

    /**
     * Incrementally merge discovered models into current model drafts without
     * overwriting any model the user already configured.
     */
    function mergeDiscoveredModels(existingDrafts, discoveredList, addAllOrIds) {
      var present = Object.create(null);
      existingDrafts.forEach(function (m) {
        var key = String(m.id || "").trim();
        if (key) present[key] = true;
      });
      var allowSet = null;
      if (Array.isArray(addAllOrIds)) {
        allowSet = Object.create(null);
        addAllOrIds.forEach(function (id) { allowSet[id] = true; });
      }
      var next = existingDrafts.slice();
      (discoveredList || []).forEach(function (item) {
        if (!item || !item.id || present[item.id]) return;
        if (allowSet && !allowSet[item.id]) return;
        present[item.id] = true;
        next.push(normalizeDraftModel(item, item.api));
      });
      return next;
    }

    function protocolSummaryBadges(models) {
      var counts = Object.create(null);
      (models || []).forEach(function (m) {
        var api = m && m.api ? m.api : "openai-responses";
        counts[api] = (counts[api] || 0) + 1;
      });
      return SUPPORTED_APIS.filter(function (api) { return counts[api] > 0; }).map(function (api) {
        return { api: api, label: T.apiBadges[api] + " × " + counts[api] };
      });
    }

    function validateHeaderInput(raw) {
      var trimmed = String(raw || "").trim().toLowerCase();
      if (!trimmed) return null;
      if (!HEADER_TOKEN_RE.test(trimmed)) return T.sessionHeaderInvalid;
      if (RESERVED_HEADERS[trimmed]) return T.sessionHeaderInvalid;
      return null;
    }

    /** Inline model rows + discovery bar shared by Create and Edit cards. */
    function ProviderFormEditor(props) {
      var isCreate = props.isCreate === true;
      var initial = props.initial || {};
      var _id = React.useState(props.providerId || "");
      var providerId = _id[0], setProviderId = _id[1];
      var _dn = React.useState(initial.displayName || "");
      var displayName = _dn[0], setDisplayName = _dn[1];
      var _url = React.useState(initial.baseURL || "");
      var baseURL = _url[0], setBaseURL = _url[1];
      var _key = React.useState("");
      var apiKey = _key[0], setApiKey = _key[1];
      var _dapi = React.useState(initial.defaultApi || "openai-responses");
      var defaultApi = _dapi[0], setDefaultApi = _dapi[1];
      var _noStore = React.useState(Boolean(initial.compat && initial.compat.supportsStore === false));
      var noStore = _noStore[0], setNoStore = _noStore[1];
      var _models = React.useState(function () {
        return Array.isArray(initial.models)
          ? initial.models.map(function (m) { return normalizeDraftModel(m, initial.defaultApi || "openai-responses"); })
          : [];
      });
      var models = _models[0], setModels = _models[1];
      var _disc = React.useState(null);
      var discovered = _disc[0], setDiscovered = _disc[1];
      var _fetching = React.useState(false);
      var fetching = _fetching[0], setFetching = _fetching[1];
      var _discErr = React.useState(null);
      var discErr = _discErr[0], setDiscErr = _discErr[1];
      var _formErr = React.useState(null);
      var formErr = _formErr[0], setFormErr = _formErr[1];
      var _saving = React.useState(false);
      var saving = _saving[0], setSaving = _saving[1];

      var resolvedKeyEnv = isCreate
        ? deriveKeyEnvName(providerId)
        : (initial.apiKeyEnv || deriveKeyEnvName(props.providerId));
      var idError = isCreate && providerId.trim()
        ? validateProviderId(providerId, props.existingIds, props.externalOccupiedRoutes)
        : null;

      var existingModelIds = Object.create(null);
      models.forEach(function (m) {
        if (m.id && m.id.trim()) existingModelIds[m.id.trim()] = true;
      });
      var freshDiscovered = (discovered || []).filter(function (item) {
        return item && item.id && !existingModelIds[item.id];
      });

      var handleDiscover = function () {
        if (!isValidHttpUrl(baseURL)) {
          setDiscErr(T.urlInvalid);
          return;
        }
        setFetching(true);
        setDiscErr(null);
        props.onDiscover({
          providerId: isCreate ? providerId.trim() : props.providerId,
          baseURL: baseURL.trim(),
          defaultApi: defaultApi,
          apiKey: apiKey.trim() || undefined,
        }).then(function (list) {
          setDiscovered(list);
          if (!list || list.length === 0) {
            setDiscErr(T.discoverEmpty);
          }
        }).catch(function (err) {
          setDiscErr(T.discoverFail + (err && err.message ? err.message : String(err)));
        }).finally(function () {
          setFetching(false);
        });
      };

      var updateModel = function (idx, patch) {
        setModels(function (prev) {
          return prev.map(function (item, i) {
            return i === idx ? Object.assign({}, item, patch) : item;
          });
        });
      };

      var toggleEffort = function (idx, effort) {
        setModels(function (prev) {
          return prev.map(function (item, i) {
            if (i !== idx) return item;
            var current = item.efforts || [];
            var exists = current.indexOf(effort) !== -1;
            var nextEfforts = exists
              ? current.filter(function (v) { return v !== effort; })
              : current.concat([effort]);
            return Object.assign({}, item, { efforts: nextEfforts });
          });
        });
      };

      var handleSubmit = function () {
        if (isCreate) {
          var idCheck = validateProviderId(providerId, props.existingIds, props.externalOccupiedRoutes);
          if (idCheck) { setFormErr(idCheck); return; }
        }
        if (!isValidHttpUrl(baseURL)) { setFormErr(T.urlInvalid); return; }
        if (models.length === 0) { setFormErr(T.modelEmpty); return; }
        var modelCheck = validateModelsUnique(models);
        if (modelCheck) { setFormErr(modelCheck); return; }

        setFormErr(null);
        setSaving(true);
        var cleanId = isCreate ? providerId.trim() : props.providerId;
        var payload = buildProviderPayload(initial, {
          displayName: displayName.trim() || cleanId,
          baseURL: baseURL.trim(),
          apiKeyEnv: resolvedKeyEnv,
          defaultApi: defaultApi,
          noStore: noStore,
          models: serializeDraftModels(models),
        });
        props.onSave({
          id: cleanId,
          payload: payload,
          apiKey: apiKey.trim() || undefined,
        }).catch(function (err) {
          setFormErr(err && err.message ? err.message : String(err));
        }).finally(function () {
          setSaving(false);
        });
      };

      return h("div", { className: "ccup_editor" },
        isCreate ? h("div", { className: "ccup_grid2" },
          h("div", { className: "ccup_field" },
            h("label", { className: "ccup_label" }, T.idLabel),
            h("input", {
              className: "ccup_input ccup_codeTag",
              placeholder: T.idPlaceholder,
              value: providerId,
              onChange: function (e) { setProviderId(e.target.value); },
            }),
            idError
              ? h("span", { className: "ccup_error" }, idError)
              : h("span", { className: "ccup_hint" }, T.idHint)
          ),
          h("div", { className: "ccup_field" },
            h("label", { className: "ccup_label" }, T.displayName),
            h("input", {
              className: "ccup_input",
              placeholder: T.displayNamePlaceholder,
              value: displayName,
              onChange: function (e) { setDisplayName(e.target.value); },
            })
          )
        ) : h("div", { className: "ccup_grid2" },
          h("div", { className: "ccup_field" },
            h("label", { className: "ccup_label" }, T.displayName),
            h("input", {
              className: "ccup_input",
              placeholder: T.displayNamePlaceholder,
              value: displayName,
              onChange: function (e) { setDisplayName(e.target.value); },
            })
          ),
          h("div", { className: "ccup_field" },
            h("label", { className: "ccup_label" }, T.defaultApi),
            h("select", {
              className: "ccup_select",
              value: defaultApi,
              onChange: function (e) { setDefaultApi(e.target.value); },
            }, SUPPORTED_APIS.map(function (api) {
              return h("option", { key: api, value: api }, T.apiNames[api]);
            }))
          )
        ),

        h("div", { className: "ccup_grid2" },
          h("div", { className: "ccup_field" },
            h("label", { className: "ccup_label" }, T.baseURL),
            h("input", {
              className: "ccup_input ccup_codeTag",
              placeholder: T.baseURLPlaceholder,
              value: baseURL,
              onChange: function (e) { setBaseURL(e.target.value); },
            }),
            h("span", { className: "ccup_hint" }, T.baseURLHint)
          ),
          h("div", { className: "ccup_field" },
            h("label", { className: "ccup_label" }, T.apiKey),
            h("input", {
              className: "ccup_input ccup_codeTag",
              type: "password",
              placeholder: props.hasStoredKey ? T.apiKeyKeepPlaceholder : T.apiKeyPlaceholder,
              value: apiKey,
              onChange: function (e) { setApiKey(e.target.value); },
            }),
            h("span", { className: "ccup_hint ccup_codeTag" }, T.apiKeyEnvLabel + resolvedKeyEnv)
          )
        ),

        isCreate ? h("div", { className: "ccup_field" },
          h("label", { className: "ccup_label" }, T.defaultApi),
          h("select", {
            className: "ccup_select",
            value: defaultApi,
            onChange: function (e) { setDefaultApi(e.target.value); },
          }, SUPPORTED_APIS.map(function (api) {
            return h("option", { key: api, value: api }, T.apiNames[api]);
          }))
        ) : null,

        h("label", { className: "ccup_checkRow", title: T.noStoreHint },
          h("input", {
            type: "checkbox",
            checked: noStore,
            onChange: function (e) { setNoStore(e.target.checked); },
          }),
          h("span", null, T.noStore)
        ),

        h("div", { className: "ccup_modelsBox" },
          h("div", { className: "ccup_modelsHead" },
            h("div", null,
              h("span", { className: "ccup_label" }, T.modelsTitle + " (" + models.length + ")"),
              h("div", { className: "ccup_hint" }, T.modelsHint)
            ),
            h("div", { className: "ccup_actions" },
              h("button", {
                type: "button",
                className: "ccup_btnCompact",
                disabled: fetching,
                onClick: handleDiscover,
              }, fetching ? T.fetching : T.fetchBtn),
              h("button", {
                type: "button",
                className: "ccup_btnCompact",
                onClick: function () {
                  setModels(function (prev) {
                    return prev.concat([normalizeDraftModel({ id: "", name: "", api: defaultApi }, defaultApi)]);
                  });
                },
              }, "+ " + T.addModel)
            )
          ),

          discErr ? h("p", { className: "ccup_error" }, discErr) : null,

          discovered && discovered.length > 0 ? h("div", { className: "ccup_discoverPanel" },
            h("div", { className: "ccup_modelsHead" },
              h("span", { className: "ccup_saved" }, T.fetchedPreview(discovered.length, freshDiscovered.length)),
              freshDiscovered.length > 0 ? h("button", {
                type: "button",
                className: "ccup_btnCompact",
                onClick: function () {
                  setModels(function (prev) { return mergeDiscoveredModels(prev, discovered, null); });
                },
              }, T.mergeNewBtn(freshDiscovered.length)) : null
            ),
            h("div", { className: "ccup_discoverList" },
              discovered.map(function (item) {
                var added = Boolean(existingModelIds[item.id]);
                return h("div", { key: item.id, className: "ccup_discoverItem" },
                  h("code", { className: "ccup_codeTag", style: { fontWeight: 500 } }, item.id),
                  item.name && item.name !== item.id
                    ? h("span", { className: "ccup_metaMuted" }, item.name)
                    : null,
                  h("span", { className: "ccup_tag" }, T.apiBadges[item.api] || item.api),
                  item.contextWindow
                    ? h("span", { className: "ccup_tag" }, Math.round(item.contextWindow / 1000) + "K")
                    : null,
                  h("span", { style: { marginLeft: "auto" } },
                    added
                      ? h("span", { className: "ccup_metaMuted" }, T.addedTag)
                      : h("button", {
                        type: "button",
                        className: "ccup_btnCompact",
                        onClick: function () {
                          setModels(function (prev) { return mergeDiscoveredModels(prev, discovered, [item.id]); });
                        },
                      }, T.addOneBtn)
                  )
                );
              })
            )
          ) : null,

          models.length === 0 ? h("p", { className: "ccup_metaMuted" }, T.modelEmpty) : null,

          models.map(function (m, idx) {
            return h("div", { key: m._key, className: "ccup_modelRow" },
              h("div", { className: "ccup_modelCols" },
                h("div", { className: "ccup_field" },
                  h("label", { className: "ccup_label" }, T.modelId),
                  h("input", {
                    className: "ccup_input ccup_codeTag",
                    value: m.id,
                    placeholder: "claude-sonnet-4-6",
                    onChange: function (e) { updateModel(idx, { id: e.target.value }); },
                  })
                ),
                h("div", { className: "ccup_field" },
                  h("label", { className: "ccup_label" }, T.modelName),
                  h("input", {
                    className: "ccup_input",
                    value: m.name,
                    placeholder: m.id || "Display name",
                    onChange: function (e) { updateModel(idx, { name: e.target.value }); },
                  })
                ),
                h("div", { className: "ccup_field" },
                  h("label", { className: "ccup_label" }, T.modelProtocol),
                  h("select", {
                    className: "ccup_select",
                    value: m.api,
                    onChange: function (e) { updateModel(idx, { api: e.target.value }); },
                  }, SUPPORTED_APIS.map(function (api) {
                    return h("option", { key: api, value: api }, T.apiNames[api]);
                  }))
                ),
                h("div", { className: "ccup_field" },
                  h("label", { className: "ccup_label" }, T.contextWindow),
                  h("input", {
                    className: "ccup_input",
                    type: "number",
                    min: 1,
                    value: m.contextWindow,
                    onChange: function (e) { updateModel(idx, { contextWindow: e.target.value }); },
                  })
                ),
                h("div", { className: "ccup_field" },
                  h("label", { className: "ccup_label" }, T.maxTokens),
                  h("input", {
                    className: "ccup_input",
                    type: "number",
                    min: 1,
                    value: m.maxTokens,
                    onChange: function (e) { updateModel(idx, { maxTokens: e.target.value }); },
                  })
                ),
                h("button", {
                  type: "button",
                  className: "ccup_btnDanger",
                  onClick: function () {
                    setModels(function (prev) { return prev.filter(function (_, i) { return i !== idx; }); });
                  },
                }, T.remove)
              ),
              h("div", { className: "ccup_effortRow" },
                h("label", { className: "ccup_checkRow" },
                  h("input", {
                    type: "checkbox",
                    checked: Boolean(m.supportsImage),
                    onChange: function (e) { updateModel(idx, { supportsImage: e.target.checked }); },
                  }),
                  h("span", null, T.supportsImage)
                ),
                h("div", { className: "ccup_effortList" },
                  h("span", { className: "ccup_label" }, T.reasoningLabel + ":"),
                  REASONING_EFFORT_LEVELS.map(function (lvl) {
                    var active = (m.efforts || []).indexOf(lvl) !== -1;
                    return h("label", { key: lvl, className: "ccup_checkRow" },
                      h("input", {
                        type: "checkbox",
                        checked: active,
                        onChange: function () { toggleEffort(idx, lvl); },
                      }),
                      h("span", null, lvl)
                    );
                  }),
                  h("label", { className: "ccup_checkRow" },
                    h("input", {
                      type: "checkbox",
                      checked: (m.efforts || []).indexOf("off") !== -1,
                      onChange: function () { toggleEffort(idx, "off"); },
                    }),
                    h("span", null, T.allowOffEffort)
                  )
                )
              )
            );
          })
        ),

        formErr ? h("p", { className: "ccup_error" }, formErr) : null,

        h("div", { className: "ccup_footer" },
          h("button", {
            type: "button",
            className: "ccup_btnSecondary",
            onClick: props.onCancel,
          }, T.cancel),
          h("button", {
            type: "button",
            className: "ccup_btnPrimary",
            disabled: props.readOnly || saving,
            onClick: handleSubmit,
          }, saving ? T.saving : (isCreate ? T.create : T.save))
        )
      );
    }

    function SessionHeaderCard(props) {
      var initial = props.initial || {};
      var _open = React.useState(false);
      var expanded = _open[0], setExpanded = _open[1];
      var _en = React.useState(initial.enabled !== false);
      var enabled = _en[0], setEnabled = _en[1];
      var _hn = React.useState(initial.headerName || "x-session-id");
      var headerName = _hn[0], setHeaderName = _hn[1];
      var _sc = React.useState(initial.scope || "all");
      var scope = _sc[0], setScope = _sc[1];
      var _pv = React.useState(Array.isArray(initial.providers) ? initial.providers.join(", ") : "");
      var providersText = _pv[0], setProvidersText = _pv[1];
      var _ow = React.useState(initial.overwrite === true);
      var overwrite = _ow[0], setOverwrite = _ow[1];
      var _saving = React.useState(false);
      var saving = _saving[0], setSaving = _saving[1];
      var _err = React.useState(null);
      var err = _err[0], setErr = _err[1];

      var resetDraft = function () {
        setEnabled(initial.enabled !== false);
        setHeaderName(initial.headerName || "x-session-id");
        setScope(initial.scope || "all");
        setProvidersText(Array.isArray(initial.providers) ? initial.providers.join(", ") : "");
        setOverwrite(initial.overwrite === true);
        setErr(null);
      };

      React.useEffect(function () {
        resetDraft();
      }, [initial.enabled, initial.headerName, initial.scope, initial.overwrite, (initial.providers || []).join(",")]);

      var headerErr = validateHeaderInput(headerName);
      var activeHeaderName = headerName.trim() || "x-session-id";

      var handleSave = function () {
        if (headerErr) { setErr(headerErr); return Promise.resolve(); }
        setErr(null);
        setSaving(true);
        var cleanHeader = activeHeaderName.toLowerCase();
        var list = providersText
          .split(",")
          .map(function (s) { return s.trim(); })
          .filter(Boolean);
        return Promise.resolve(props.onSave({
          enabled: enabled,
          headerName: cleanHeader,
          overwrite: overwrite,
          scope: scope,
          providers: list,
        })).then(function () {
          setExpanded(false);
        }).catch(function (e) {
          setErr(T.saveFail + (e && e.message ? e.message : String(e)));
        }).finally(function () {
          setSaving(false);
        });
      };

      return h("div", { className: "ccup_card" },
        h("div", { className: "ccup_cardHead" },
          h("div", { className: "ccup_identity" },
            h("span", { className: "ccup_dot " + (enabled ? "ccup_dotOk" : "ccup_dotMissing") }),
            h("span", { className: "ccup_name" }, T.sessionTitle),
            h("span", { className: "ccup_tag" }, enabled ? T.sessionStatusOn : T.sessionStatusOff),
            enabled ? h("span", { className: "ccup_tag ccup_codeTag" }, activeHeaderName) : null,
            enabled ? h("span", { className: "ccup_tag" }, (T.scopeShort && T.scopeShort[scope]) || scope) : null
          ),
          h("div", { className: "ccup_actions" },
            h("button", {
              type: "button",
              className: "ccup_btnCompact",
              "aria-expanded": expanded,
              onClick: function () { setExpanded(function (v) { return !v; }); },
            }, expanded ? T.collapse : T.sessionAdvanced)
          )
        ),
        expanded ? h("div", { className: "ccup_editor" },
          h("p", { className: "ccup_intro", style: { marginTop: 0 } }, T.sessionIntro),
          h("label", { className: "ccup_checkRow" },
            h("input", {
              type: "checkbox",
              checked: enabled,
              onChange: function (e) { setEnabled(e.target.checked); },
            }),
            h("span", null, T.sessionEnabled)
          ),
          h("div", { className: "ccup_grid2" },
            h("div", { className: "ccup_field" },
              h("label", { className: "ccup_label" }, T.sessionHeaderName),
              h("input", {
                className: "ccup_input ccup_codeTag",
                value: headerName,
                onChange: function (e) { setHeaderName(e.target.value); },
              }),
              headerErr ? h("span", { className: "ccup_error" }, headerErr) : null
            ),
            h("div", { className: "ccup_field" },
              h("label", { className: "ccup_label" }, T.sessionScope),
              h("select", {
                className: "ccup_select",
                value: scope,
                onChange: function (e) { setScope(e.target.value); },
              },
                h("option", { value: "all" }, T.scopeAll),
                h("option", { value: "plugin-only" }, T.scopePluginOnly),
                h("option", { value: "custom" }, T.scopeCustom)
              )
            )
          ),
          scope === "custom" ? h("div", { className: "ccup_field" },
            h("label", { className: "ccup_label" }, T.sessionProviders),
            h("input", {
              className: "ccup_input ccup_codeTag",
              placeholder: T.sessionProvidersPlaceholder,
              value: providersText,
              onChange: function (e) { setProvidersText(e.target.value); },
            })
          ) : null,
          h("label", { className: "ccup_checkRow" },
            h("input", {
              type: "checkbox",
              checked: overwrite,
              onChange: function (e) { setOverwrite(e.target.checked); },
            }),
            h("span", null, T.sessionOverwrite)
          ),
          err ? h("p", { className: "ccup_error" }, err) : null,
          h("div", { className: "ccup_footer" },
            h("button", {
              type: "button",
              className: "ccup_btnSecondary",
              onClick: function () {
                resetDraft();
                setExpanded(false);
              },
            }, T.cancel),
            h("button", {
              type: "button",
              className: "ccup_btnPrimary",
              disabled: props.readOnly || saving || Boolean(headerErr),
              onClick: handleSave,
            }, saving ? T.saving : T.sessionSave)
          )
        ) : null
      );
    }

    function describeCredentialsBatched(credentialsApi, refs) {
      if (!refs || refs.length === 0 || !credentialsApi || !credentialsApi.describe) {
        return Promise.resolve({ values: {}, error: null });
      }
      var chunks = [];
      for (var i = 0; i < refs.length; i += CREDENTIAL_DESCRIBE_BATCH) {
        chunks.push(refs.slice(i, i + CREDENTIAL_DESCRIBE_BATCH));
      }
      var merged = {};
      return chunks.reduce(function (chain, batch) {
        return chain.then(function (acc) {
          if (acc.error) return acc;
          return credentialsApi.describe(batch).then(function (res) {
            if (!res || res.ok === false) {
              return { values: acc.values, error: (res && res.error && res.error.message) || "credential describe failed" };
            }
            Object.assign(acc.values, res.value || {});
            return acc;
          });
        });
      }, Promise.resolve({ values: merged, error: null }));
    }

    function CcUseSection(props) {
      var api = props.api;
      React.useEffect(injectStyles, []);

      var _st = React.useState({
        loading: true,
        writable: true,
        revision: 0,
        snapshot: { providers: {}, sessionHeader: {} },
        credentials: {},
        credentialError: null,
        externalOccupiedRoutes: {},
        notice: null,
        savedNotice: null,
      });
      var state = _st[0], setState = _st[1];
      var _exp = React.useState(null);
      var expandedId = _exp[0], setExpandedId = _exp[1];
      var _add = React.useState(false);
      var showAdd = _add[0], setShowAdd = _add[1];
      var _del = React.useState(null);
      var confirmDeleteId = _del[0], setConfirmDeleteId = _del[1];
      var revRef = React.useRef(undefined);
      var queueRef = React.useRef(Promise.resolve());

      var load = React.useCallback(function (keepMessage) {
        return Promise.all([
          api.settings.describe(),
          api.llm.listProviders ? api.llm.listProviders() : Promise.resolve({ ok: true, value: [] }),
        ]).then(function (results) {
          var sRes = results[0];
          var pRes = results[1];
          var nsList = sRes && sRes.ok ? (sRes.value.namespaces || []) : [];
          var writable = sRes && sRes.ok ? sRes.value.writable !== false : true;
          var desc = nsList.find(function (item) { return item.ns === NS; });
          var snap = (desc && desc.value) ? desc.value : { providers: {}, sessionHeader: {} };
          var rev = desc && typeof desc.revision === "number" ? desc.revision : 0;
          revRef.current = rev;

          var providersObj = snap.providers && typeof snap.providers === "object" ? snap.providers : {};
          var ownRoutes = Object.create(null);
          var refs = [];
          Object.keys(providersObj).forEach(function (id) {
            ownRoutes["cc-use:" + id] = true;
            var ref = (providersObj[id] && providersObj[id].apiKeyEnv) || deriveKeyEnvName(id);
            if (refs.indexOf(ref) === -1) refs.push(ref);
          });

          var ext = Object.create(null);
          if (pRes && pRes.ok && Array.isArray(pRes.value)) {
            pRes.value.forEach(function (entry) {
              if (entry && entry.id && !ownRoutes[entry.id]) {
                ext[entry.id] = true;
              }
            });
          }

          return describeCredentialsBatched(api.credentials, refs).then(function (credResult) {
            setState(function (prev) {
              return {
                loading: false,
                writable: writable,
                revision: rev,
                snapshot: snap,
                credentials: credResult.values,
                credentialError: credResult.error,
                externalOccupiedRoutes: ext,
                notice: keepMessage ? prev.notice : null,
                savedNotice: keepMessage ? prev.savedNotice : null,
              };
            });
          });
        }).catch(function (err) {
          setState(function (prev) {
            return Object.assign({}, prev, {
              loading: false,
              notice: err && err.message ? err.message : String(err),
            });
          });
        });
      }, [api]);

      React.useEffect(function () { load(false); }, [load]);

      React.useEffect(function () {
        if (!props.events || typeof props.events.on !== "function") return;
        var offSettings = props.events.on("settings/document-updated", function () { load(false); });
        var offCreds = props.events.on("credentials/reference-updated", function () { load(false); });
        return function () {
          if (typeof offSettings === "function") offSettings();
          if (typeof offCreds === "function") offCreds();
        };
      }, [props.events, load]);

      var writeOps = function (ops) {
        var run = queueRef.current.then(function () {
          return api.settings.mutate(NS, ops, revRef.current);
        }).then(function (res) {
          if (res && res.ok) {
            if (res.value && typeof res.value.revision === "number") {
              revRef.current = res.value.revision;
            }
            setState(function (prev) {
              return Object.assign({}, prev, { notice: null, savedNotice: T.savedNotice });
            });
            return load(true);
          }
          if (res && res.error && res.error.code === "settings/conflict") {
            setState(function (prev) {
              return Object.assign({}, prev, { notice: T.conflictNotice, savedNotice: null });
            });
            return load(true).then(function () {
              throw new Error(T.conflictNotice);
            });
          }
          var msg = (res && res.error && res.error.message) || "unknown error";
          throw new Error(T.saveFail + msg);
        });
        queueRef.current = run.catch(function () {});
        return run;
      };

      var discoverModels = function (reqPayload) {
        if (typeof props.discover === "function") {
          return props.discover(reqPayload);
        }
        return fetch(DISCOVER_ROUTE, {
          method: "POST",
          headers: Object.assign({ "content-type": "application/json" }, function () {
            var hObj = {};
            hObj[DISCOVER_HEADER] = "1";
            return hObj;
          }()),
          body: JSON.stringify(reqPayload),
        }).then(function (res) {
          return res.json().then(function (body) {
            if (!res.ok || !body || body.ok !== true) {
              throw new Error((body && body.error) || ("HTTP " + res.status));
            }
            return body.models || [];
          });
        });
      };

      var providersObj = (state.snapshot && state.snapshot.providers) || {};
      var providerIds = Object.keys(providersObj);
      var existingIdMap = Object.create(null);
      providerIds.forEach(function (id) { existingIdMap[id] = true; });

      var handleSaveProvider = function (arg) {
        // Persist settings BEFORE credentials so a settings/conflict or validation
        // failure never overwrites ~/.dsh/.credentials.yaml out of order.
        return writeOps([{ op: "set", path: ["providers", arg.id], value: arg.payload }]).then(function () {
          if (!arg.apiKey || !api.credentials || !api.credentials.set) return;
          return api.credentials.set(arg.payload.apiKeyEnv, arg.apiKey).then(function (r) {
            if (r && r.ok === false) {
              setState(function (prev) {
                return Object.assign({}, prev, {
                  notice: T.savedPartialCredFail + (r.error ? r.error.message : "credential save failed"),
                  savedNotice: null,
                });
              });
              return;
            }
            return load(true);
          });
        }).then(function () {
          setShowAdd(false);
          setExpandedId(null);
          setConfirmDeleteId(null);
        });
      };

      var handleDeleteProvider = function (id) {
        writeOps([{ op: "unset", path: ["providers", id] }]).then(function () {
          if (expandedId === id) setExpandedId(null);
          setConfirmDeleteId(null);
        }).catch(function (err) {
          setState(function (prev) {
            return Object.assign({}, prev, { notice: err && err.message ? err.message : String(err) });
          });
        });
      };

      return h("div", { className: "ccup_section" },
        h("div", { className: "ccup_headRow" },
          h("div", null,
            h("h2", { className: "ccup_title" }, T.title),
            h("p", { className: "ccup_intro" }, T.intro)
          ),
          h("button", {
            type: "button",
            className: "ccup_btnPrimary",
            disabled: !state.writable || showAdd,
            onClick: function () { setShowAdd(true); setExpandedId(null); setConfirmDeleteId(null); },
          }, "+ " + T.addProvider)
        ),

        !state.writable ? h("p", { className: "ccup_notice" }, T.readOnlyNotice) : null,
        state.credentialError ? h("p", { className: "ccup_notice" }, T.credDescribeFail + state.credentialError) : null,
        state.notice ? h("p", { className: "ccup_notice", role: "alert" }, state.notice) : null,
        state.savedNotice ? h("p", { className: "ccup_saved" }, state.savedNotice) : null,

        showAdd ? h("div", { className: "ccup_card" },
          h(ProviderFormEditor, {
            key: "create:" + state.revision,
            isCreate: true,
            existingIds: existingIdMap,
            externalOccupiedRoutes: state.externalOccupiedRoutes,
            readOnly: !state.writable,
            onDiscover: discoverModels,
            onCancel: function () { setShowAdd(false); },
            onSave: handleSaveProvider,
          })
        ) : null,

        state.loading ? h("p", { className: "ccup_metaMuted" }, T.loading) : null,

        !state.loading && providerIds.length === 0 && !showAdd
          ? h("div", { className: "ccup_card" }, h("p", { className: "ccup_metaMuted" }, T.emptyProviders))
          : null,

        h("div", { className: "ccup_cards" },
          providerIds.map(function (id) {
            var item = providersObj[id] || {};
            var keyEnv = item.apiKeyEnv || deriveKeyEnvName(id);
            var credInfo = state.credentials[keyEnv];
            var hasKey = Boolean(credInfo && credInfo.configured === true);
            var isExpanded = expandedId === id;
            var isConfirmingDelete = confirmDeleteId === id;
            var badges = protocolSummaryBadges(item.models);
            var title = item.displayName || id;

            return h("div", { key: id, className: "ccup_card" },
              h("div", { className: "ccup_cardHead" },
                h("div", { className: "ccup_identity" },
                  h("span", {
                    className: "ccup_dot " + (hasKey ? "ccup_dotOk" : "ccup_dotMissing"),
                    title: hasKey ? T.credConfigured : T.credMissing,
                  }),
                  h("span", { className: "ccup_name" }, title),
                  h("span", { className: "ccup_tag ccup_codeTag" }, "cc-use:" + id),
                  h("span", { className: "ccup_tag" }, T.modelSummary((item.models || []).length)),
                  badges.map(function (b) {
                    return h("span", { key: b.api, className: "ccup_tag" }, b.label);
                  })
                ),
                h("div", { className: "ccup_actions" },
                  h("button", {
                    type: "button",
                    className: "ccup_btnCompact",
                    onClick: function () {
                      setShowAdd(false);
                      setConfirmDeleteId(null);
                      setExpandedId(isExpanded ? null : id);
                    },
                  }, isExpanded ? T.collapse : T.edit),
                  isConfirmingDelete
                    ? h(React.Fragment, null,
                      h("button", {
                        type: "button",
                        className: "ccup_btnDangerSolid",
                        disabled: !state.writable,
                        onClick: function () { handleDeleteProvider(id); },
                      }, T.confirmRemoveBtn),
                      h("button", {
                        type: "button",
                        className: "ccup_btnCompact",
                        onClick: function () { setConfirmDeleteId(null); },
                      }, T.cancel)
                    )
                    : h("button", {
                      type: "button",
                      className: "ccup_btnDanger",
                      disabled: !state.writable,
                      onClick: function () { setConfirmDeleteId(id); },
                    }, T.remove)
                )
              ),
              item.baseURL ? h("div", { className: "ccup_metaMuted ccup_codeTag" }, item.baseURL) : null,
              isExpanded ? h(ProviderFormEditor, {
                key: id + ":" + state.revision,
                isCreate: false,
                providerId: id,
                initial: item,
                hasStoredKey: hasKey,
                existingIds: existingIdMap,
                externalOccupiedRoutes: state.externalOccupiedRoutes,
                readOnly: !state.writable,
                onDiscover: discoverModels,
                onCancel: function () { setExpandedId(null); },
                onSave: handleSaveProvider,
              }) : null
            );
          })
        ),

        h(SessionHeaderCard, {
          initial: state.snapshot && state.snapshot.sessionHeader,
          readOnly: !state.writable,
          onSave: function (nextSession) {
            return writeOps([{ op: "set", path: ["sessionHeader"], value: nextSession }]);
          },
        })
      );
    }

    var inject = ["slots", "remote", "remote.settings", "remote.credentials", "remote.llm"];

    function apply(ctx) {
      var slots = ctx.get("slots");
      if (!slots) return;
      slots.inject("settings.section", function () {
        return slots.register({
          name: "settings.section",
          id: "cc-use-providers",
          order: 19,
          label: function () { return T.nav; },
          inject: function () {
            var remote = ctx.get("remote");
            return {
              api: {
                settings: ctx.get("remote.settings"),
                credentials: ctx.get("remote.credentials"),
                llm: ctx.get("remote.llm"),
              },
              events: remote && typeof remote.$on === "function" ? { on: function (ev, fn) { return remote.$on(ev, fn); } } : undefined,
            };
          },
        }, function (props) {
          return React.createElement(CcUseSection, { api: props.api, events: props.events });
        });
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.CcUseSection = CcUseSection;
    exports.SessionHeaderCard = SessionHeaderCard;
    exports.deriveKeyEnvName = deriveKeyEnvName;
    exports.validateProviderId = validateProviderId;
    exports.validateModelsUnique = validateModelsUnique;
    exports.mergeDiscoveredModels = mergeDiscoveredModels;
    exports.buildProviderPayload = buildProviderPayload;
    exports.serializeDraftModels = serializeDraftModels;
    exports.effortsToList = effortsToList;
    exports.listToEfforts = listToEfforts;
    exports.describeCredentialsBatched = describeCredentialsBatched;
    return module.exports;
  },
});
