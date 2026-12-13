import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  DISCOVER_HEADER,
  createDiscoverRouteHandler,
  discoverFromGateway,
  parseDiscoveredModels,
} from "../lib/discovery.js";

test("parseDiscoveredModels extracts cc-use full metadata and handles case-insensitive supported_endpoint_types", () => {
  const payload = {
    object: "list",
    data: [
      {
        id: "claude-sonnet-4-6",
        display_name: "Claude Sonnet 4.6",
        api: "anthropic-messages",
        context_window: 1000000,
        max_output_tokens: 64000,
        input_modalities: ["text", "image"],
        reasoning: true,
        supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }, { effort: "max" }],
      },
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        supported_endpoint_types: ["OpenAI", "Gemini"],
        limit: { context: 1048576, output: 65536 },
        modalities: { input: ["text", "image"], output: ["text"] },
      },
      {
        id: "claude-opus-4-6",
        supportedEndpoints: ["  Anthropic  ", "OpenAI"],
      },
      {
        id: "claude-sonnet-4-6",
        api: "openai-completions",
      },
    ],
  };

  const models = parseDiscoveredModels(payload, "openai-responses");
  assert.equal(models.length, 3);
  assert.deepEqual(models[0], {
    id: "claude-sonnet-4-6",
    name: "Claude Sonnet 4.6",
    api: "anthropic-messages",
    contextWindow: 1000000,
    maxTokens: 64000,
    input: ["text", "image"],
    reasoningEfforts: ["low", "high", "max"],
  });
  assert.equal(models[1].api, "openai-completions");
  assert.equal(models[2].api, "anthropic-messages");
});

test("discoverFromGateway queries /v1/models, rejects invalid key characters, and redacts secrets", async () => {
  let seenAuth = null;
  let seenPath = null;
  const server = http.createServer((req, res) => {
    seenPath = req.url;
    seenAuth = req.headers.authorization;
    if (seenAuth !== "Bearer secret-gw-token") {
      res.writeHead(401);
      res.end("Unauthorized");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      data: [{ id: "gpt-5", api: "openai-responses", context_window: 400000, max_output_tokens: 128000 }],
    }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  try {
    const models = await discoverFromGateway({
      baseURL: `http://127.0.0.1:${port}/v1`,
      apiKey: "secret-gw-token",
    });
    assert.equal(seenPath, "/v1/models");
    assert.equal(models.length, 1);
    assert.equal(models[0].api, "openai-responses");

    await assert.rejects(
      () => discoverFromGateway({
        baseURL: `http://127.0.0.1:${port}`,
        apiKey: "bad\r\nsecret-token",
      }),
      (err) => {
        assert.match(err.message, /invalid characters/i);
        assert.equal(err.message.includes("secret-token"), false);
        return true;
      },
    );

    await assert.rejects(
      () => discoverFromGateway({
        baseURL: `http://127.0.0.1:${port}`,
        apiKey: "bad-secret-value",
      }),
      (err) => {
        assert.match(err.message, /401/);
        assert.equal(err.message.includes("bad-secret-value"), false);
        return true;
      },
    );
  } finally {
    server.close();
  }
});

test("createDiscoverRouteHandler enforces session auth, same-authority Origin, cross-site check, and saved providerId lookup", async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      data: [{ id: "gemini-2.5-pro", api: "google-generative-ai", context_window: 1048576 }],
    }));
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const upPort = upstream.address().port;

  let resolvedArg = null;
  const handler = createDiscoverRouteHandler({
    authorizeRequest: (req) => (req.headers.cookie === "dsh=ok" ? undefined : 401),
    resolveStoredCredential: async (arg) => {
      resolvedArg = arg;
      return "stored-key-123";
    },
  });
  const apiServer = http.createServer(handler);
  await new Promise((r) => apiServer.listen(0, "127.0.0.1", r));
  const apiPort = apiServer.address().port;

  try {
    const getRes = await fetch(`http://127.0.0.1:${apiPort}`);
    assert.equal(getRes.status, 405);

    const unauthRes = await fetch(`http://127.0.0.1:${apiPort}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: `http://127.0.0.1:${apiPort}`,
        [DISCOVER_HEADER]: "1",
      },
      body: JSON.stringify({ baseURL: `http://127.0.0.1:${upPort}` }),
    });
    assert.equal(unauthRes.status, 401);

    // DSH Desktop's Electron bridge strips Origin and Sec-Fetch-Site when forwarding to loopback Host;
    // absent Origin with valid cookie + loopback Host + discover header must succeed.
    const desktopForwardedRes = await fetch(`http://127.0.0.1:${apiPort}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "dsh=ok",
        [DISCOVER_HEADER]: "1",
      },
      body: JSON.stringify({ baseURL: `http://127.0.0.1:${upPort}` }),
    });
    assert.equal(desktopForwardedRes.status, 200);
    const desktopJson = await desktopForwardedRes.json();
    assert.equal(desktopJson.ok, true);
    assert.equal(desktopJson.models[0].id, "gemini-2.5-pro");

    // Opaque "null" Origin must be rejected
    const nullOriginRes = await fetch(`http://127.0.0.1:${apiPort}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "dsh=ok",
        origin: "null",
        [DISCOVER_HEADER]: "1",
      },
      body: JSON.stringify({ baseURL: `http://127.0.0.1:${upPort}` }),
    });
    assert.equal(nullOriginRes.status, 403);

    // Explicit empty Origin header must be rejected (sent via node:http so undici does not drop it)
    const emptyOriginStatus = await new Promise((resolve, reject) => {
      const payload = JSON.stringify({ baseURL: `http://127.0.0.1:${upPort}` });
      const req = http.request({
        hostname: "127.0.0.1",
        port: apiPort,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
          cookie: "dsh=ok",
          origin: "",
          [DISCOVER_HEADER]: "1",
        },
      }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      });
      req.on("error", reject);
      req.end(payload);
    });
    assert.equal(emptyOriginStatus, 403);

    // Cross-site Sec-Fetch-Site must be rejected even when Origin is absent
    const crossSiteRes = await fetch(`http://127.0.0.1:${apiPort}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "dsh=ok",
        "sec-fetch-site": "cross-site",
        [DISCOVER_HEADER]: "1",
      },
      body: JSON.stringify({ baseURL: `http://127.0.0.1:${upPort}` }),
    });
    assert.equal(crossSiteRes.status, 403);

    // Missing discovery custom header must be rejected
    const noDiscoverHeaderRes = await fetch(`http://127.0.0.1:${apiPort}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "dsh=ok",
        origin: `http://127.0.0.1:${apiPort}`,
      },
      body: JSON.stringify({ baseURL: `http://127.0.0.1:${upPort}` }),
    });
    assert.equal(noDiscoverHeaderRes.status, 403);

    // Wrong port Origin must be rejected (strict host+port match)
    const wrongPortOrigin = await fetch(`http://127.0.0.1:${apiPort}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "dsh=ok",
        origin: "http://127.0.0.1:9999",
        [DISCOVER_HEADER]: "1",
      },
      body: JSON.stringify({ baseURL: `http://127.0.0.1:${upPort}` }),
    });
    assert.equal(wrongPortOrigin.status, 403);

    // Valid same-authority Origin + session cookie succeeds, and never forwards untrusted apiKeyEnv
    const okRes = await fetch(`http://127.0.0.1:${apiPort}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "dsh=ok",
        origin: `http://127.0.0.1:${apiPort}`,
        [DISCOVER_HEADER]: "1",
      },
      body: JSON.stringify({
        providerId: "main",
        apiKeyEnv: "DEEPSEEK_API_KEY",
        baseURL: `http://127.0.0.1:${upPort}`,
      }),
    });
    assert.equal(okRes.status, 200);
    const json = await okRes.json();
    assert.equal(json.ok, true);
    assert.equal(json.models[0].api, "google-generative-ai");
    assert.deepEqual(resolvedArg, { providerId: "main" });

    // Invalid key characters return 400 with no secret echo
    const badKeyRes = await fetch(`http://127.0.0.1:${apiPort}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "dsh=ok",
        origin: `http://127.0.0.1:${apiPort}`,
        [DISCOVER_HEADER]: "1",
      },
      body: JSON.stringify({
        baseURL: `http://127.0.0.1:${upPort}`,
        apiKey: "secret\nleak",
      }),
    });
    assert.equal(badKeyRes.status, 400);
    const badJson = await badKeyRes.json();
    assert.equal(badJson.error.includes("leak"), false);
  } finally {
    apiServer.close();
    upstream.close();
  }
});
