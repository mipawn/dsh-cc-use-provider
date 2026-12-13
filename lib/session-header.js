/**
 * Integrated session-ID and OpenCode-Go request header injection attached via
 * `llm-pi-ai/request-headers`.
 *
 * @module dsh-cc-use-provider/session-header
 */

import { stripRoutePrefix } from "./protocols.js";

export const DEFAULT_HEADER_NAME = "x-session-id";
export const OPENCODE_SESSION_HEADER = "x-opencode-session";
export const OPENCODE_CLIENT_HEADER = "x-opencode-client";
export const DEFAULT_OPENCODE_CLIENT = "deepseek-harness";
export const DEFAULT_HEADER_NAMES = [DEFAULT_HEADER_NAME, OPENCODE_SESSION_HEADER];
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

function normalizeStaticHeaderValue(name, rawValue) {
  if (typeof rawValue !== "string") return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  try {
    new Headers([[name, trimmed]]);
    return trimmed;
  } catch {
    return null;
  }
}

function normalizeHeaderNames(source) {
  if (Array.isArray(source.headerNames) && source.headerNames.length > 0) {
    const names = [];
    for (const raw of source.headerNames) {
      if (typeof raw !== "string" || !raw.trim()) continue;
      try {
        const normalized = normalizeHeaderName(raw);
        if (!names.includes(normalized)) names.push(normalized);
      } catch {
        // Skip invalid entries rather than breaking request header injection.
      }
    }
    return names.length > 0 ? names : [...DEFAULT_HEADER_NAMES];
  }
  if (typeof source.headerName === "string" && source.headerName.trim() !== "") {
    try {
      return [normalizeHeaderName(source.headerName)];
    } catch {
      return [...DEFAULT_HEADER_NAMES];
    }
  }
  return [...DEFAULT_HEADER_NAMES];
}

function normalizeStaticHeaders(rawStatic) {
  if (!rawStatic || typeof rawStatic !== "object" || Array.isArray(rawStatic)) {
    return {};
  }
  const result = {};
  for (const [rawKey, rawVal] of Object.entries(rawStatic)) {
    if (typeof rawKey !== "string" || !rawKey.trim()) continue;
    let key;
    try {
      key = normalizeHeaderName(rawKey);
    } catch {
      continue;
    }
    const val = normalizeStaticHeaderValue(key, rawVal);
    if (val !== null) {
      result[key] = val;
    }
  }
  return result;
}

/**
 * Normalize `sessionHeader` settings into a strict, ready-to-use config.
 */
export function normalizeSessionHeaderConfig(rawConfig) {
  const source = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
  const enabled = source.enabled !== false;
  const headerNames = normalizeHeaderNames(source);
  const staticHeaders = normalizeStaticHeaders(source.staticHeaders);
  const overwrite = source.overwrite === true;
  const rawScope = typeof source.scope === "string" ? source.scope.trim() : "all";
  const scope = VALID_SCOPES.includes(rawScope) ? rawScope : "all";
  const providers = Array.isArray(source.providers)
    ? [...new Set(source.providers.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean))]
    : [];

  return { enabled, headerNames, staticHeaders, overwrite, scope, providers };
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
    if (code <= 0x1f || code === 0x7f || code > 0xff) return null;
  }
  return trimmed;
}

function matchesCustomProviders(route, allowedList) {
  if (typeof route !== "string" || route.length === 0) return false;
  if (allowedList.includes(route)) return true;
  const bare = stripRoutePrefix(route);
  return bare.length > 0 && allowedList.includes(bare);
}

function scopeMatches(config, provider, getOwnedRoutes) {
  if (config.scope === "plugin-only") {
    const owned = typeof getOwnedRoutes === "function" ? getOwnedRoutes() : new Set();
    return owned.has(provider);
  }
  if (config.scope === "custom") {
    return matchesCustomProviders(provider, config.providers);
  }
  return true;
}

/**
 * Build the synchronous `llm-pi-ai/request-headers` waterfall listener.
 * Supports per-route `opencodeHeaders` shortcuts (`x-opencode-session` and
 * `x-opencode-client`) as well as global multi-header / static-header rules.
 */
export function createSessionHeaderListener(
  getConfig,
  getOwnedRoutes = () => new Set(),
  getOpencodeRoutes = () => new Set(),
) {
  return function onPiAiRequestHeaders(request, headers, next) {
    const config = typeof getConfig === "function" ? getConfig() : normalizeSessionHeaderConfig(getConfig);
    const sessionId = sanitizeSessionId(request?.sessionId);
    const provider = request?.provider;
    const overwrite = config?.overwrite === true;

    if (config && config.enabled !== false && scopeMatches(config, provider, getOwnedRoutes)) {
      for (const [key, value] of Object.entries(config.staticHeaders ?? {})) {
        if (overwrite || !headers.has(key)) {
          headers.set(key, value);
        }
      }
      if (sessionId) {
        for (const headerName of config.headerNames ?? []) {
          if (overwrite || !headers.has(headerName)) {
            headers.set(headerName, sessionId);
          }
        }
      }
    }

    const opencodeRoutes = typeof getOpencodeRoutes === "function" ? getOpencodeRoutes() : new Set();
    if (opencodeRoutes.has(provider)) {
      if (sessionId && (overwrite || !headers.has(OPENCODE_SESSION_HEADER))) {
        headers.set(OPENCODE_SESSION_HEADER, sessionId);
      }
      if (!headers.has(OPENCODE_CLIENT_HEADER)) {
        headers.set(OPENCODE_CLIENT_HEADER, DEFAULT_OPENCODE_CLIENT);
      }
    }

    return next();
  };
}
