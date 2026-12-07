import test from "node:test";
import assert from "node:assert/strict";
import {
  createMultiProtocolProvider,
  deriveKeyEnvName,
  normalizeBaseUrlForApi,
  normalizeDiscoveryRoot,
  resolveReasoning,
  routeKeyOf,
  stripRoutePrefix,
} from "../lib/protocols.js";

test("routeKeyOf and stripRoutePrefix handle cc-use namespace cleanly", () => {
  assert.equal(routeKeyOf("deepseek"), "cc-use:deepseek");
  assert.equal(routeKeyOf("opencode-go"), "cc-use:opencode-go");
  assert.equal(stripRoutePrefix("cc-use:deepseek"), "deepseek");
  assert.equal(stripRoutePrefix("other-route"), "other-route");
  assert.equal(deriveKeyEnvName("opencode-go"), "CC_USE_OPENCODE_GO_API_KEY");
});

test("normalizeBaseUrlForApi handles plain host and versioned endpoints for all 4 protocols", () => {
  assert.equal(normalizeBaseUrlForApi("http://127.0.0.1:12345", "openai-responses"), "http://127.0.0.1:12345/v1");
  assert.equal(normalizeBaseUrlForApi("http://127.0.0.1:12345/v1/responses", "openai-responses"), "http://127.0.0.1:12345/v1");
  assert.equal(normalizeBaseUrlForApi("http://127.0.0.1:12345/v1beta", "openai-completions"), "http://127.0.0.1:12345/v1");
  assert.equal(normalizeBaseUrlForApi("http://127.0.0.1:12345/v1", "anthropic-messages"), "http://127.0.0.1:12345");
  assert.equal(normalizeBaseUrlForApi("http://127.0.0.1:12345/v1/messages", "anthropic-messages"), "http://127.0.0.1:12345");
  assert.equal(normalizeBaseUrlForApi("http://127.0.0.1:12345", "google-generative-ai"), "http://127.0.0.1:12345/v1beta");
  assert.equal(normalizeBaseUrlForApi("http://127.0.0.1:12345/v1", "google-generative-ai"), "http://127.0.0.1:12345/v1beta");
  assert.equal(normalizeBaseUrlForApi("http://127.0.0.1:12345/v1beta/models", "google-generative-ai"), "http://127.0.0.1:12345/v1beta");

  assert.equal(normalizeDiscoveryRoot("http://127.0.0.1:12345/v1/models"), "http://127.0.0.1:12345");
  assert.equal(normalizeDiscoveryRoot("http://127.0.0.1:12345/v1beta"), "http://127.0.0.1:12345");
});

test("resolveReasoning builds pi-ai thinkingLevelMap consistently", () => {
  assert.deepEqual(resolveReasoning(undefined), { reasoning: false });
  assert.deepEqual(resolveReasoning(false), { reasoning: false });
  assert.deepEqual(resolveReasoning(["off", "low", "high"]), {
    reasoning: true,
    thinkingLevelMap: {
      minimal: null,
      low: "low",
      medium: null,
      high: "high",
      xhigh: null,
      max: null,
    },
  });
});

test("createMultiProtocolProvider dispatches each model to its own wire protocol", async () => {
  const calls = [];
  const makeFakeProtocol = (protoName) => () => ({
    stream: (model, context, options) => ({ proto: protoName, mode: "stream", modelId: model.id, apiKey: options.apiKey }),
    streamSimple: (model, context, options) => {
      calls.push({ protoName, modelId: model.id, baseUrl: model.baseUrl });
      return { proto: protoName, mode: "streamSimple" };
    },
  });

  const models = [
    { id: "gpt-5", api: "openai-responses", baseUrl: "http://127.0.0.1:12345/v1" },
    { id: "claude-sonnet-4-6", api: "anthropic-messages", baseUrl: "http://127.0.0.1:12345" },
    { id: "gemini-2.5-pro", api: "google-generative-ai", baseUrl: "http://127.0.0.1:12345/v1beta" },
  ];

  const provider = createMultiProtocolProvider({
    routeId: "cc-use:main",
    displayName: "CC Use Main",
    baseURL: "http://127.0.0.1:12345/v1",
    models,
    apiFactories: {
      "openai-responses": makeFakeProtocol("responses"),
      "openai-completions": makeFakeProtocol("completions"),
      "anthropic-messages": makeFakeProtocol("anthropic"),
      "google-generative-ai": makeFakeProtocol("gemini"),
    },
  });

  provider.streamSimple(models[0], {}, {});
  provider.streamSimple(models[1], {}, {});
  provider.streamSimple(models[2], {}, {});

  assert.deepEqual(calls, [
    { protoName: "responses", modelId: "gpt-5", baseUrl: "http://127.0.0.1:12345/v1" },
    { protoName: "anthropic", modelId: "claude-sonnet-4-6", baseUrl: "http://127.0.0.1:12345" },
    { protoName: "gemini", modelId: "gemini-2.5-pro", baseUrl: "http://127.0.0.1:12345/v1beta" },
  ]);

  const resolvedAuth = await provider.auth.apiKey.resolve({ credential: { key: "tok-123" } });
  assert.deepEqual(resolvedAuth, { auth: { apiKey: "tok-123" }, source: "CC Use Main" });
});
