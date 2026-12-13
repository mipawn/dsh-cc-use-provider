import test from "node:test";
import assert from "node:assert/strict";
import { apply, readPiAiProfileDefaults, resolvePluginProfiles } from "../lib/index.js";

test("readPiAiProfileDefaults provides required PiAiAdapter image/timeout defaults", () => {
  const defaults = readPiAiProfileDefaults();
  assert.equal(Number.isSafeInteger(defaults.requestImageBudgetCount) && defaults.requestImageBudgetCount > 0, true);
  assert.equal(Number.isSafeInteger(defaults.imageOffloadCountQuantum) && defaults.imageOffloadCountQuantum > 0, true);
  assert.equal(defaults.imageOffloadCountQuantum <= defaults.maxRequestImages, true);
  assert.equal(Number.isFinite(defaults.streamIdleTimeoutMs) && defaults.streamIdleTimeoutMs > 0, true);
  assert.equal(defaults.defaultContextWindow, undefined);
  assert.equal(defaults.defaultMaxTokens, undefined);
});

test("resolvePluginProfiles creates namespaced cc-use:<id> profiles with per-model protocols, headers, and compat", () => {
  const profiles = resolvePluginProfiles({
    deepseek: {
      displayName: "My Gateway",
      baseURL: "http://127.0.0.1:12345",
      defaultApi: "openai-responses",
      opencodeHeaders: true,
      compat: { supportsStore: false },
      models: [
        {
          id: "gpt-5",
          api: "openai-responses",
          contextWindow: 400000,
          maxTokens: 128000,
          headers: { "x-model-tag": "gpt5" },
        },
        {
          id: "claude-sonnet-4-6",
          api: "anthropic-messages",
          contextWindow: 1000000,
          maxTokens: 64000,
          compat: { forceAdaptiveThinking: true },
        },
        {
          id: "gemini-2.5-pro",
          api: "google-generative-ai",
          contextWindow: 1048576,
          maxTokens: 65536,
        },
      ],
    },
  });

  assert.equal(profiles.has("cc-use:deepseek"), true);
  const profile = profiles.get("cc-use:deepseek");
  assert.equal(profile.catalogError, undefined);
  assert.equal(profile.apiKeyEnv, "CC_USE_DEEPSEEK_API_KEY");
  assert.equal(profile.opencodeHeaders, true);
  assert.equal(Number.isSafeInteger(profile.requestImageBudgetCount), true);
  assert.equal(Number.isSafeInteger(profile.imageOffloadCountQuantum), true);

  const models = profile.piProvider.getModels();
  assert.equal(models.length, 3);
  assert.equal(models[0].baseUrl, "http://127.0.0.1:12345/v1");
  assert.deepEqual(models[0].headers, { "x-model-tag": "gpt5" });
  assert.deepEqual(models[0].compat, { supportsStore: false });
  assert.equal(models[1].baseUrl, "http://127.0.0.1:12345");
  assert.deepEqual(models[1].compat, { supportsStore: false, forceAdaptiveThinking: true });
  assert.equal(models[2].baseUrl, "http://127.0.0.1:12345/v1beta");
});

test("resolvePluginProfiles isolates duplicate model IDs and invalid retryPolicy per provider", () => {
  const profiles = resolvePluginProfiles({
    broken: {
      baseURL: "http://127.0.0.1:12345",
      models: [
        { id: "dup-model", api: "openai-responses" },
        { id: "dup-model", api: "anthropic-messages" },
      ],
    },
    badretry: {
      baseURL: "http://127.0.0.1:12345",
      retryPolicy: { attempts: 0 },
      models: [{ id: "gpt-5", api: "openai-responses" }],
    },
    badenv: {
      baseURL: "http://127.0.0.1:12345",
      apiKeyEnv: "bad-key-name",
      models: [{ id: "gpt-5", api: "openai-responses" }],
    },
    badheader: {
      baseURL: "http://127.0.0.1:12345",
      headers: { "x-secret": "secret-\r\n-value" },
      models: [{ id: "gpt-5", api: "openai-responses" }],
    },
    healthy: {
      baseURL: "http://127.0.0.1:12345",
      models: [{ id: "dup-model", api: "google-generative-ai" }],
    },
  });

  assert.match(profiles.get("cc-use:broken").catalogError, /more than once/);
  assert.equal(profiles.get("cc-use:broken").piProvider, undefined);
  assert.ok(profiles.get("cc-use:badretry").catalogError);
  assert.equal(profiles.get("cc-use:badretry").piProvider, undefined);
  assert.ok(profiles.get("cc-use:badenv").catalogError);
  assert.equal(profiles.get("cc-use:badenv").piProvider, undefined);
  assert.match(profiles.get("cc-use:badheader").catalogError, /x-secret/);
  assert.doesNotMatch(profiles.get("cc-use:badheader").catalogError, /secret-/);
  assert.equal(profiles.get("cc-use:healthy").catalogError, undefined);
  assert.equal(profiles.get("cc-use:healthy").piProvider.getModels()[0].id, "dup-model");
});

test("apply skips occupied routes, wires opencodeHeaders, and skips custom settings UI/webServer", () => {
  const registeredAdapters = [];
  const registeredDirectory = [];
  const warnings = [];
  const listeners = new Map();
  const injectedServices = [];

  const ctx = {
    fiber: { entry: { options: { id: "llm-cc-use" } } },
    logger: { warn: (m) => warnings.push(m), error: () => {}, debug: () => {} },
    on: (event, fn) => listeners.set(event, fn),
    get: () => undefined,
    inject: (deps) => injectedServices.push(deps),
    waterfall: (_ev, _req, headers, fallback) => fallback(headers),
    llm: {
      listProviders: () => [{ id: "cc-use:occupied", name: "External" }],
      listConfigurableProviders: () => [{ provider: "cc-use:occupied" }],
      registerAdapter: (routes) => {
        registeredAdapters.push(routes);
        const h = () => {};
        h.replace = (next) => registeredAdapters.push(next);
        return h;
      },
      registerConfigurableProviders: (entries) => {
        registeredDirectory.push(entries);
        const h = () => {};
        h.replace = (next) => registeredDirectory.push(next);
        return h;
      },
    },
  };

  const config = {
    providers: {
      get: () => ({
        occupied: {
          baseURL: "http://127.0.0.1:12345",
          models: [{ id: "gpt-5", api: "openai-responses" }],
        },
        clean: {
          baseURL: "http://127.0.0.1:12345",
          opencodeHeaders: true,
          models: [{ id: "gemini-2.5-pro", api: "google-generative-ai" }],
        },
      }),
    },
    sessionHeader: {
      get: () => ({ enabled: false, headerNames: ["x-session-id"], overwrite: false, scope: "all", providers: [] }),
    },
  };

  apply(ctx, config);
  assert.deepEqual(registeredAdapters, [["cc-use:clean"]]);
  assert.deepEqual(registeredDirectory[0].map((e) => e.provider), ["cc-use:clean"]);
  assert.equal(warnings.some((w) => w.includes("cc-use:occupied")), true);
  assert.deepEqual(injectedServices, []);
  assert.equal(listeners.has("llm-pi-ai/request-headers"), true);

  const onHeaders = listeners.get("llm-pi-ai/request-headers");
  const out = new Headers();
  onHeaders({ provider: "cc-use:clean", sessionId: "sess-123" }, out, () => out);
  assert.equal(out.get("x-opencode-session"), "sess-123");
  assert.equal(out.get("x-opencode-client"), "deepseek-harness");
});
