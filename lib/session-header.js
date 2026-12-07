/**
 * Integrated session-ID request header injection (replaces standalone
 * `dsh-session-header`), attached via `llm-pi-ai/request-headers`.
 *
 * @module dsh-cc-use-provider/session-header
 */

import { stripRoutePrefix } from "./protocols.js";

export const DEFAULT_HEADER_NAME = "x-session-id";
export const VALID_SCOPES = ["all", "plugin-only", "custom"];

const MAX_SESSION_ID_LENGTH = 256;
const HTTP_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

const RESERVED_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "x-goog-api-key",
  "proxy-authorization",
  "host",
  "content-length",
  "content-type",
  "cookie",
  "connection",
  "transfer-encoding",
  "upgrade",
]);

/**
 * Validate and normalize an HTTP header name. Returns the lowercased name or
 * throws a clear diagnostic Error.
 */
export function normalizeHeaderName(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return DEFAULT_HEADER_NAME;
  }
  if (typeof raw !== "string") {
    throw new Error("dsh-cc-use-provider: headerName must be a non-empty string");
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized || !HTTP_TOKEN_RE.test(normalized)) {
    throw new Error("dsh-cc-use-provider: headerName is not a valid HTTP header token");
  }
  if (RESERVED_HEADERS.has(normalized)) {
    throw new Error(`dsh-cc-use-provider: headerName "${normalized}" is reserved and cannot be used`);
  }
  return normalized;
}

/**
 * Normalize `sessionHeader` settings into a strict, ready-to-use config.
 */
export function normalizeSessionHeaderConfig(rawConfig) {
  const source = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
  const enabled = source.enabled !== false;
  let headerName = DEFAULT_HEADER_NAME;
  try {
    headerName = normalizeHeaderName(source.headerName);
  } catch {
    headerName = DEFAULT_HEADER_NAME;
  }
  const overwrite = source.overwrite === true;
  const rawScope = typeof source.scope === "string" ? source.scope.trim() : "all";
  const scope = VALID_SCOPES.includes(rawScope) ? rawScope : "all";
  const providers = Array.isArray(source.providers)
    ? [...new Set(source.providers.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean))]
    : [];

  return { enabled, headerName, overwrite, scope, providers };
}

/**
 * Sanitize a dynamic session ID from `PiAiRequestHeaderContext`.
 */
export function sanitizeSessionId(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SESSION_ID_LENGTH) return null;
  for (let index = 0; index < trimmed.length; index += 1) {
    const code = trimmed.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  return trimmed;
}

function matchesCustomProviders(route, allowedList) {
  if (typeof route !== "string" || route.length === 0) return false;
  if (allowedList.includes(route)) return true;
  const bare = stripRoutePrefix(route);
  return bare.length > 0 && allowedList.includes(bare);
}

/**
 * Build the synchronous `llm-pi-ai/request-headers` waterfall listener.
 * Reads live config and owned routes on every call so settings updates apply
 * immediately without restart.
 */
export function createSessionHeaderListener(getConfig, getOwnedRoutes = () => new Set()) {
  return function onPiAiRequestHeaders(request, headers, next) {
    const config = typeof getConfig === "function" ? getConfig() : normalizeSessionHeaderConfig(getConfig);
    if (!config || config.enabled === false) {
      return next();
    }
    const sessionId = sanitizeSessionId(request?.sessionId);
    if (!sessionId) {
      return next();
    }

    const provider = request?.provider;
    if (config.scope === "plugin-only") {
      const owned = typeof getOwnedRoutes === "function" ? getOwnedRoutes() : new Set();
      if (!owned.has(provider)) {
        return next();
      }
    } else if (config.scope === "custom") {
      if (!matchesCustomProviders(provider, config.providers)) {
        return next();
      }
    }

    if (config.overwrite || !headers.has(config.headerName)) {
      headers.set(config.headerName, sessionId);
    }
    return next();
  };
}
