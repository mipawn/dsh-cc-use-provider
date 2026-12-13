import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HEADER_NAME,
  DEFAULT_HEADER_NAMES,
  DEFAULT_OPENCODE_CLIENT,
  OPENCODE_CLIENT_HEADER,
  OPENCODE_SESSION_HEADER,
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
  assert.equal(sanitizeSessionId("非latin1"), null);
  assert.equal(sanitizeSessionId("a".repeat(257)), null);
});

test("normalizeSessionHeaderConfig supports headerNames, legacy headerName, and safe staticHeaders", () => {
  const defaults = normalizeSessionHeaderConfig({});
  assert.deepEqual(defaults.headerNames, DEFAULT_HEADER_NAMES);
  assert.deepEqual(defaults.staticHeaders, {});

  const legacy = normalizeSessionHeaderConfig({ headerName: "  X-Custom-Session " });
  assert.deepEqual(legacy.headerNames, ["x-custom-session"]);

  const multi = normalizeSessionHeaderConfig({
    headerNames: ["x-session-id", "authorization", "x-opencode-session", "x-session-id"],
    staticHeaders: {
      "X-OpenCode-Client": "my-client",
      authorization: "Bearer leaked",
      "bad header": "value",
      "x-bad-val": "line1\r\nline2",
    },
  });
  assert.deepEqual(multi.headerNames, ["x-session-id", "x-opencode-session"]);
  assert.deepEqual(multi.staticHeaders, { "x-opencode-client": "my-client" });
});

test("createSessionHeaderListener injects multiple headers, staticHeaders, and respects scopes", () => {
  let config = normalizeSessionHeaderConfig({
    enabled: true,
    headerNames: ["x-session-id", "x-opencode-session"],
    staticHeaders: { "x-trace-source": "dsh" },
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

  // scope=all injects all headerNames + staticHeaders without overwriting existing headers
  const allHeaders = run({ provider: "deepseek", sessionId: "s-1" }, { "x-session-id": "existing" });
  assert.equal(allHeaders.get("x-session-id"), "existing");
  assert.equal(allHeaders.get("x-opencode-session"), "s-1");
  assert.equal(allHeaders.get("x-trace-source"), "dsh");

  // scope=plugin-only injects only on owned routes
  config = normalizeSessionHeaderConfig({ ...config, scope: "plugin-only" });
  assert.equal(run({ provider: "deepseek", sessionId: "s-2" }).get("x-opencode-session"), null);
  assert.equal(run({ provider: "cc-use:main", sessionId: "s-2" }).get("x-opencode-session"), "s-2");

  // scope=custom matches either bare or prefixed provider id and respects overwrite=true
  config = normalizeSessionHeaderConfig({
    ...config,
    scope: "custom",
    providers: ["main", "anthropic"],
    overwrite: true,
  });
  const customHeaders = run({ provider: "cc-use:main", sessionId: "s-3" }, { "x-session-id": "old" });
  assert.equal(customHeaders.get("x-session-id"), "s-3");
  assert.equal(customHeaders.get("x-opencode-session"), "s-3");
  assert.equal(run({ provider: "openai", sessionId: "s-3" }).get("x-session-id"), null);

  // enabled=false turns off global injection cleanly
  config = normalizeSessionHeaderConfig({ ...config, enabled: false });
  assert.equal(run({ provider: "cc-use:main", sessionId: "s-4" }).get("x-session-id"), null);
});

test("createSessionHeaderListener opencodeRoutes shortcut injects opencode headers even when global sessionHeader is disabled", () => {
  const config = normalizeSessionHeaderConfig({
    enabled: false,
    headerNames: ["x-session-id"],
    overwrite: false,
    scope: "custom",
    providers: [],
  });
  const owned = new Set(["cc-use:opencode"]);
  const opencodeRoutes = new Set(["cc-use:opencode"]);
  const listener = createSessionHeaderListener(() => config, () => owned, () => opencodeRoutes);

  const run = (request, initialHeaders = {}) => {
    const headers = new Headers(initialHeaders);
    listener(request, headers, () => headers);
    return headers;
  };

  const h1 = run({ provider: "cc-use:opencode", sessionId: "sess-oc-1" });
  assert.equal(h1.get(OPENCODE_SESSION_HEADER), "sess-oc-1");
  assert.equal(h1.get(OPENCODE_CLIENT_HEADER), DEFAULT_OPENCODE_CLIENT);
  assert.equal(h1.get("x-session-id"), null);

  // Preserves user-supplied x-opencode-client header
  const h2 = run(
    { provider: "cc-use:opencode", sessionId: "sess-oc-2" },
    { [OPENCODE_CLIENT_HEADER]: "custom-client" },
  );
  assert.equal(h2.get(OPENCODE_SESSION_HEADER), "sess-oc-2");
  assert.equal(h2.get(OPENCODE_CLIENT_HEADER), "custom-client");

  // Non-opencode route stays untouched when global sessionHeader is disabled
  const h3 = run({ provider: "cc-use:other", sessionId: "sess-other" });
  assert.equal(h3.get(OPENCODE_SESSION_HEADER), null);
  assert.equal(h3.get(OPENCODE_CLIENT_HEADER), null);
});

test("createSessionHeaderListener lets global staticHeaders override default x-opencode-client", () => {
  const config = normalizeSessionHeaderConfig({
    enabled: true,
    headerNames: ["x-session-id"],
    staticHeaders: { "x-opencode-client": "static-override" },
    overwrite: false,
    scope: "all",
    providers: [],
  });
  const opencodeRoutes = new Set(["cc-use:opencode"]);
  const listener = createSessionHeaderListener(() => config, () => opencodeRoutes, () => opencodeRoutes);

  const headers = new Headers();
  listener({ provider: "cc-use:opencode", sessionId: "sess-1" }, headers, () => headers);
  assert.equal(headers.get(OPENCODE_CLIENT_HEADER), "static-override");
  assert.equal(headers.get(OPENCODE_SESSION_HEADER), "sess-1");
});
