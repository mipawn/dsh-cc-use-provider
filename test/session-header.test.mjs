import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HEADER_NAME,
  createSessionHeaderListener,
  normalizeHeaderName,
  normalizeSessionHeaderConfig,
  sanitizeSessionId,
} from "../lib/session-header.js";

test("normalizeHeaderName rejects reserved headers and invalid tokens", () => {
  assert.equal(normalizeHeaderName(undefined), DEFAULT_HEADER_NAME);
  assert.equal(normalizeHeaderName("  X-Session-Trace "), "x-session-trace");
  assert.throws(() => normalizeHeaderName("authorization"), /reserved/);
  assert.throws(() => normalizeHeaderName("x-goog-api-key"), /reserved/);
  assert.throws(() => normalizeHeaderName("bad header"), /valid HTTP header token/);
});

test("sanitizeSessionId trims valid ids and rejects control characters or oversized values", () => {
  assert.equal(sanitizeSessionId("  sess-01  "), "sess-01");
  assert.equal(sanitizeSessionId(""), null);
  assert.equal(sanitizeSessionId("bad\r\ninject"), null);
  assert.equal(sanitizeSessionId("a".repeat(257)), null);
});

test("createSessionHeaderListener honors enabled, overwrite, and scopes (all / plugin-only / custom)", () => {
  let config = normalizeSessionHeaderConfig({
    enabled: true,
    headerName: "x-session-id",
    overwrite: false,
    scope: "all",
    providers: [],
  });
  const owned = new Set(["cc-use:main"]);
  const listener = createSessionHeaderListener(() => config, () => owned);

  const run = (request, initialHeaders = {}) => {
    const headers = new Headers(initialHeaders);
    let nextCalled = false;
    listener(request, headers, () => {
      nextCalled = true;
      return headers;
    });
    assert.equal(nextCalled, true);
    return headers;
  };

  // scope=all covers official + plugin routes without overwriting existing header
  assert.equal(run({ provider: "deepseek", sessionId: "s-1" }).get("x-session-id"), "s-1");
  assert.equal(
    run({ provider: "cc-use:main", sessionId: "s-1" }, { "x-session-id": "existing" }).get("x-session-id"),
    "existing",
  );

  // scope=plugin-only injects only on owned routes
  config = normalizeSessionHeaderConfig({ ...config, scope: "plugin-only" });
  assert.equal(run({ provider: "deepseek", sessionId: "s-2" }).get("x-session-id"), null);
  assert.equal(run({ provider: "cc-use:main", sessionId: "s-2" }).get("x-session-id"), "s-2");

  // scope=custom matches either bare or prefixed provider id and respects overwrite=true
  config = normalizeSessionHeaderConfig({
    ...config,
    scope: "custom",
    providers: ["main", "anthropic"],
    overwrite: true,
  });
  assert.equal(
    run({ provider: "cc-use:main", sessionId: "s-3" }, { "x-session-id": "old" }).get("x-session-id"),
    "s-3",
  );
  assert.equal(run({ provider: "openai", sessionId: "s-3" }).get("x-session-id"), null);

  // enabled=false turns off injection cleanly
  config = normalizeSessionHeaderConfig({ ...config, enabled: false });
  assert.equal(run({ provider: "cc-use:main", sessionId: "s-4" }).get("x-session-id"), null);
});
