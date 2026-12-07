import test from "node:test";
import assert from "node:assert/strict";
import { apply, resolvePluginProfiles } from "../lib/index.js";

test("resolvePluginProfiles creates namespaced cc-use:<id> profiles with per-model protocols", () => {
  const profiles = resolvePluginProfiles({
    deepseek: {
      displayName: "My Gateway",
      baseURL: "http://127.0.0.1:12345",
      defaultApi: "openai-responses",
      models: [
        { id: "gpt-5", api: "openai-responses", contextWindow: 400000, maxTokens: 128000 },
        { id: "claude-sonnet-4-6", api: "anthropic-messages", contextWindow: 1000000, maxTokens: 64000 },
        { id: "gemini-2.5-pro", api: "google-generative-ai", contextWindow: 1048576, maxTokens: 65536 },
      ],
    },
  });

  assert.equal(profiles.has("cc-use:deepseek"), true);
  const profile = profiles.get("cc-use:deepseek");
  assert.equal(profile.catalogError, undefined);
  assert.equal(profile.apiKeyEnv, "CC_USE_DEEPSEEK_API_KEY");
  const models = profile.piProvider.getModels();
  assert.equal(models.length, 3);
  assert.equal(models[0].baseUrl, "http://127.0.0.1:12345/v1");
  assert.equal(models[1].baseUrl, "http://127.0.0.1:12345");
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
    healthy: {
      baseURL: "http://127.0.0.1:12345",
      models: [{ id: "dup-model", api: "google-generative-ai" }],
    },
  });

  assert.match(profiles.get("cc-use:broken").catalogError, /more than once/);
  assert.equal(profiles.get("cc-use:broken").piProvider, undefined);
  assert.ok(profiles.get("cc-use:badretry").catalogError);
  assert.equal(profiles.get("cc-use:badretry").piProvider, undefined);
  assert.equal(profiles.get("cc-use:healthy").catalogError, undefined);
  assert.equal(profiles.get("cc-use:healthy").piProvider.getModels()[0].id, "dup-model");
});

test("apply skips externally occupied cc-use:<id> routes without failing healthy routes", () => {
  const registeredAdapters = [];
  const registeredDirectory = [];
  const warnings = [];
  const listeners = new Map();

  const ctx = {
    fiber: { entry: { options: { id: "llm-cc-use" } } },
    logger: { warn: (m) => warnings.push(m), error: () => {}, debug: () => {} },
    on: (event, fn) => listeners.set(event, fn),
    get: () => undefined,
    inject: () => {},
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
      registerModelDiscovery: () => {},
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
          models: [{ id: "gemini-2.5-pro", api: "google-generative-ai" }],
        },
      }),
    },
    sessionHeader: {
      get: () => ({ enabled: true, headerName: "x-session-id", overwrite: false, scope: "all", providers: [] }),
    },
  };

  apply(ctx, config);
  assert.deepEqual(registeredAdapters, [["cc-use:clean"]]);
  assert.deepEqual(registeredDirectory[0].map((e) => e.provider), ["cc-use:clean"]);
  assert.equal(warnings.some((w) => w.includes("cc-use:occupied")), true);
  assert.equal(listeners.has("llm-pi-ai/request-headers"), true);
});
