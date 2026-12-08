import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

function loadClientModule() {
  const code = fs.readFileSync(path.resolve("lib/client.js"), "utf8");
  let loaded = null;
  const states = [];
  let hookIdx = 0;
  const reactStub = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (init) => {
      const idx = hookIdx++;
      if (!(idx in states)) {
        states[idx] = typeof init === "function" ? init() : init;
      }
      const setState = (next) => {
        states[idx] = typeof next === "function" ? next(states[idx]) : next;
      };
      return [states[idx], setState];
    },
    useEffect: () => {},
    useRef: (init) => ({ current: init }),
    useCallback: (fn) => fn,
  };
  const resetHooks = () => {
    hookIdx = 0;
  };
  const resetAllHooks = () => {
    states.length = 0;
    hookIdx = 0;
  };
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load: ({ id, factory }) => {
          loaded = { id, exports: factory((name) => {
            if (name === "react") return reactStub;
            throw new Error("Unexpected require: " + name);
          }) };
        },
      },
    },
    navigator: { language: "zh-CN" },
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    Promise,
    URL,
    Set,
    Map,
  };
  vm.runInNewContext(code, sandbox, { filename: "lib/client.js" });
  return { ...loaded, resetHooks, resetAllHooks };
}

function collectNodes(node, pred, out = []) {
  if (node == null || typeof node === "boolean") return out;
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, pred, out);
    return out;
  }
  if (typeof node === "object") {
    if (pred(node)) out.push(node);
    collectNodes(node.children, pred, out);
  }
  return out;
}

function collectText(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (typeof node === "object") return collectText(node.children);
  return "";
}

test("lib/client.js validates provider IDs within plugin and model uniqueness within provider", () => {
  const { id, exports } = loadClientModule();
  assert.equal(id, "dsh-cc-use-provider");

  // Allows built-in DSH names like deepseek / opencode-go cleanly because of cc-use:<id> prefixing
  assert.equal(exports.validateProviderId("deepseek", {}, {}), null);
  assert.equal(exports.validateProviderId("opencode-go", {}, {}), null);

  // Blocks invalid format, duplicates within plugin, and extreme cc-use:<id> collision
  assert.ok(exports.validateProviderId("123bad", {}, {}));
  assert.ok(exports.validateProviderId("deepseek", { deepseek: true }, {}));
  assert.ok(exports.validateProviderId("deepseek", {}, { "cc-use:deepseek": true }));

  assert.equal(
    exports.validateModelsUnique([
      { id: "gpt-5", contextWindow: 400000, maxTokens: 128000 },
      { id: "gemini-2.5-pro", contextWindow: 1048576, maxTokens: 65536 },
    ]),
    null,
  );
  assert.ok(
    exports.validateModelsUnique([
      { id: "gpt-5", contextWindow: 400000, maxTokens: 128000 },
      { id: "gpt-5", contextWindow: 400000, maxTokens: 128000 },
    ]),
  );
});

test("mergeDiscoveredModels incrementally adds new models without overwriting existing user overrides", () => {
  const { exports } = loadClientModule();
  const existing = [
    {
      id: "claude-sonnet-4-6",
      name: "My Custom Sonnet",
      api: "openai-responses",
      contextWindow: 500000,
      maxTokens: 32000,
      supportsImage: true,
      efforts: ["high"],
    },
  ];
  const discovered = [
    {
      id: "claude-sonnet-4-6",
      name: "Upstream Name",
      api: "anthropic-messages",
      contextWindow: 1000000,
      maxTokens: 64000,
      input: ["text", "image"],
      reasoningEfforts: ["low", "high"],
    },
    {
      id: "gemini-2.5-pro",
      name: "Gemini 2.5 Pro",
      api: "google-generative-ai",
      contextWindow: 1048576,
      maxTokens: 65536,
      input: ["text", "image"],
    },
  ];

  const merged = exports.mergeDiscoveredModels(existing, discovered, null);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].name, "My Custom Sonnet");
  assert.equal(merged[0].api, "openai-responses");
  assert.equal(merged[1].id, "gemini-2.5-pro");
  assert.equal(merged[1].api, "google-generative-ai");
  assert.equal(merged[1].supportsImage, true);
});

test("buildProviderPayload preserves untouched advanced fields and listToEfforts handles explicit off", () => {
  const { exports } = loadClientModule();
  const payload = exports.buildProviderPayload({
    headers: { "x-custom": "1" },
    defaultContextWindow: 128000,
    streamIdleTimeoutMs: 600000,
    compat: { customFlag: true, supportsStore: false },
  }, {
    displayName: "Updated",
    baseURL: "http://127.0.0.1:12345",
    apiKeyEnv: "CC_USE_MAIN_API_KEY",
    defaultApi: "anthropic-messages",
    noStore: false,
    models: [],
  });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(payload.headers)), { "x-custom": "1" });
  assert.equal(payload.defaultContextWindow, 128000);
  assert.equal(payload.streamIdleTimeoutMs, 600000);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(payload.compat)), { customFlag: true });

  assert.deepStrictEqual(JSON.parse(JSON.stringify(exports.listToEfforts(["low", "high"]))), { low: "low", high: "high" });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(exports.listToEfforts(["off", "low"]))), { off: null, low: "low" });
  assert.equal(exports.listToEfforts(["off"]), undefined);
});

test("describeCredentialsBatched splits requests over 64 refs cleanly", async () => {
  const { exports } = loadClientModule();
  const batches = [];
  const refs = Array.from({ length: 70 }, (_, i) => `CC_USE_K${i}_API_KEY`);
  const res = await exports.describeCredentialsBatched({
    describe: async (chunk) => {
      batches.push(chunk.length);
      return { ok: true, value: Object.fromEntries(chunk.map((r) => [r, { configured: true }])) };
    },
  }, refs);
  assert.deepEqual(batches, [64, 6]);
  assert.equal(res.error, null);
  assert.equal(res.values.CC_USE_K69_API_KEY.configured, true);
});

test("client apply returns disposer from slots.inject and registers settings.section", () => {
  const { exports } = loadClientModule();
  const registrations = [];
  let returnedDisposer = null;
  const fakeCtx = {
    get: (name) => {
      if (name === "slots") {
        return {
          inject: (_slotName, fn) => { returnedDisposer = fn(); },
          register: (meta, render) => {
            registrations.push({ meta, render });
            return () => {};
          },
        };
      }
      return {};
    },
  };
  exports.apply(fakeCtx);
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].meta.id, "cc-use-providers");
  assert.equal(registrations[0].meta.name, "settings.section");
  assert.equal(typeof returnedDisposer, "function");
});

test("SessionHeaderCard defaults to enabled + collapsed and expands on clicking advanced button", () => {
  const { exports, resetHooks, resetAllHooks } = loadClientModule();
  const { SessionHeaderCard } = exports;

  const renderCard = (props) => {
    resetHooks();
    return SessionHeaderCard(props);
  };

  // 1. Default enabled & collapsed
  resetAllHooks();
  let tree = renderCard({ initial: {}, readOnly: false, onSave: async () => {} });
  assert.equal(collectNodes(tree, (n) => n.type === "input" || n.type === "select").length, 0);
  assert.equal(collectNodes(tree, (n) => n.type === "span" && String(n.props.className || "").includes("ccup_dotOk")).length, 1);
  const summaryText = collectText(tree);
  assert.ok(summaryText.includes("已开启"));
  assert.ok(summaryText.includes("x-session-id"));
  assert.ok(summaryText.includes("全部路由"));

  const toggleBtn = collectNodes(tree, (n) => n.type === "button")[0];
  assert.equal(toggleBtn.props["aria-expanded"], false);
  assert.equal(collectText(toggleBtn).trim(), "高级设置");

  // 2. Clicking toggle expands the editor fields
  toggleBtn.props.onClick();
  tree = renderCard({ initial: {}, readOnly: false, onSave: async () => {} });
  const expandedBtn = collectNodes(tree, (n) => n.type === "button")[0];
  assert.equal(expandedBtn.props["aria-expanded"], true);

  const inputs = collectNodes(tree, (n) => n.type === "input");
  const selects = collectNodes(tree, (n) => n.type === "select");
  assert.equal(inputs.length, 3);
  assert.equal(inputs[0].props.type, "checkbox");
  assert.equal(inputs[0].props.checked, true);
  assert.equal(inputs[1].props.value, "x-session-id");
  assert.equal(inputs[2].props.type, "checkbox");
  assert.equal(inputs[2].props.checked, false);
  assert.equal(selects.length, 1);
  assert.equal(selects[0].props.value, "all");

  const buttonsText = collectNodes(tree, (n) => n.type === "button").map((b) => collectText(b).trim());
  assert.ok(buttonsText.includes("取消"));
  assert.ok(buttonsText.includes("保存会话头设置"));

  // 3. Explicit disabled renders closed status indicator when collapsed
  resetAllHooks();
  const disabledTree = renderCard({ initial: { enabled: false }, readOnly: false, onSave: async () => {} });
  assert.equal(collectNodes(disabledTree, (n) => n.type === "span" && String(n.props.className || "").includes("ccup_dotMissing")).length, 1);
  assert.ok(collectText(disabledTree).includes("已关闭"));
});
