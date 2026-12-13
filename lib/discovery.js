/**
 * Model discovery against `cc-use` / OpenAI-compatible `/v1/models` endpoints
 * and the loopback `webServer` route that preserves full model metadata
 * (`api`, `contextWindow`, `maxTokens`, `input`, `reasoningEfforts`) for the
 * web settings UI.
 *
 * @module dsh-cc-use-provider/discovery
 */

import {
  DEFAULT_API,
  SUPPORTED_APIS,
  THINKING_LEVELS,
  isValidHttpUrl,
  normalizeDiscoveryRoot,
} from "./protocols.js";

export const DISCOVER_ROUTE = "/api/dsh-cc-use-provider/discover";
export const DISCOVER_HEADER = "x-dsh-cc-use-discover";
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BODY_BYTES = 64 * 1024;

const ENDPOINT_TYPE_PRIORITY = ["openai-response", "anthropic", "openai", "gemini"];

class DiscoveryInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "DiscoveryInputError";
  }
}

function mapEndpointTypeToApi(endpointType) {
  switch (String(endpointType ?? "").trim().toLowerCase()) {
    case "openai-response":
    case "openai-responses":
      return "openai-responses";
    case "openai":
    case "openai-completions":
      return "openai-completions";
    case "anthropic":
    case "anthropic-messages":
      return "anthropic-messages";
    case "gemini":
    case "google-generative-ai":
      return "google-generative-ai";
    default:
      return undefined;
  }
}

function positiveInt(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isInteger(candidate) && candidate > 0) {
      return candidate;
    }
  }
  return undefined;
}

function normalizeInputList(entry) {
  const raw = Array.isArray(entry?.input_modalities)
    ? entry.input_modalities
    : Array.isArray(entry?.modalities?.input)
      ? entry.modalities.input
      : Array.isArray(entry?.input)
        ? entry.input
        : undefined;
  if (!raw || raw.length === 0) return ["text"];
  const hasImage = raw.some((item) => {
    const value = String(item).toLowerCase();
    return value === "image" || value === "vision";
  });
  return hasImage ? ["text", "image"] : ["text"];
}

function normalizeReasoningList(entry) {
  const levels = [];
  if (Array.isArray(entry?.supported_reasoning_levels)) {
    for (const item of entry.supported_reasoning_levels) {
      const effort = typeof item === "string" ? item : item?.effort;
      if (typeof effort === "string") {
        const lower = effort.trim().toLowerCase();
        if (THINKING_LEVELS.includes(lower) && !levels.includes(lower)) {
          levels.push(lower);
        }
      }
    }
  } else if (Array.isArray(entry?.reasoning_options)) {
    for (const group of entry.reasoning_options) {
      if (Array.isArray(group?.values)) {
        for (const val of group.values) {
          const lower = String(val).trim().toLowerCase();
          if (THINKING_LEVELS.includes(lower) && !levels.includes(lower)) {
            levels.push(lower);
          }
        }
      }
    }
  } else if (entry?.reasoning === true) {
    return ["low", "medium", "high"];
  }
  return levels.some((l) => l !== "off") ? levels : undefined;
}

function detectApi(entry, defaultApi) {
  if (typeof entry?.api === "string") {
    const trimmed = entry.api.trim().toLowerCase();
    if (SUPPORTED_APIS.includes(trimmed)) return trimmed;
  }
  const rawTypes = Array.isArray(entry?.supported_endpoint_types)
    ? entry.supported_endpoint_types
    : Array.isArray(entry?.supportedEndpoints)
      ? entry.supportedEndpoints
      : undefined;
  if (rawTypes && rawTypes.length > 0) {
    const normalizedTypes = rawTypes
      .filter((t) => typeof t === "string")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    for (const preferred of ENDPOINT_TYPE_PRIORITY) {
      if (normalizedTypes.includes(preferred)) {
        const mapped = mapEndpointTypeToApi(preferred);
        if (mapped) return mapped;
      }
    }
    for (const type of normalizedTypes) {
      const mapped = mapEndpointTypeToApi(type);
      if (mapped) return mapped;
    }
  }
  return SUPPORTED_APIS.includes(defaultApi) ? defaultApi : DEFAULT_API;
}

function isUsableHeaderToken(raw) {
  if (typeof raw !== "string") return false;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code >= 0x7f) return false;
  }
  return true;
}

/**
 * Parse a `GET /v1/models` (or Gemini `/v1beta/models` fallback) payload into
 * normalized model entries preserving `cc-use` metadata.
 */
export function parseDiscoveredModels(payload, defaultApi = DEFAULT_API) {
  const seen = new Set();
  const out = [];

  if (Array.isArray(payload?.data)) {
    for (const item of payload.data) {
      if (!item || typeof item !== "object" || typeof item.id !== "string") continue;
      const id = item.id.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const displayName = [item.display_name, item.name]
        .find((v) => typeof v === "string" && v.trim().length > 0)
        ?.trim();
      const contextWindow = positiveInt(item.context_window, item.contextWindow, item.limit?.context);
      const maxTokens = positiveInt(item.max_output_tokens, item.maxTokens, item.limit?.output);
      const input = normalizeInputList(item);
      const reasoningEfforts = normalizeReasoningList(item);
      const api = detectApi(item, defaultApi);

      out.push({
        id,
        name: displayName || id,
        api,
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        ...(maxTokens !== undefined ? { maxTokens } : {}),
        input,
        ...(reasoningEfforts !== undefined ? { reasoningEfforts } : {}),
      });
    }
    return out;
  }

  if (Array.isArray(payload?.models)) {
    for (const item of payload.models) {
      if (!item || typeof item !== "object" || typeof item.name !== "string") continue;
      const rawName = item.name.trim();
      const id = rawName.startsWith("models/") ? rawName.slice("models/".length) : rawName;
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const displayName = typeof item.displayName === "string" && item.displayName.trim().length > 0
        ? item.displayName.trim()
        : id;
      const contextWindow = positiveInt(item.inputTokenLimit);
      const maxTokens = positiveInt(item.outputTokenLimit);

      out.push({
        id,
        name: displayName,
        api: "google-generative-ai",
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        ...(maxTokens !== undefined ? { maxTokens } : {}),
        input: ["text"],
      });
    }
  }

  return out;
}

async function readBoundedText(response, maxBytes) {
  const claimedLength = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(claimedLength) && claimedLength > maxBytes) {
    try { await response.body?.cancel(); } catch {}
    throw new Error(`discovery response exceeds ${maxBytes} bytes`);
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`discovery response exceeds ${maxBytes} bytes`);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch {}
      throw new Error(`discovery response exceeds ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Query a `cc-use` or OpenAI-compatible gateway's `/v1/models` endpoint and
 * return normalized model entries. Never includes API keys in thrown errors.
 */
export async function discoverFromGateway({
  baseURL,
  apiKey,
  defaultApi = DEFAULT_API,
  headers = {},
  signal,
  timeoutMs = DEFAULT_DISCOVERY_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
}) {
  if (!isValidHttpUrl(baseURL)) {
    throw new DiscoveryInputError("Base URL must be an absolute http:// or https:// URL");
  }
  const root = normalizeDiscoveryRoot(baseURL);
  if (!root) {
    throw new DiscoveryInputError("Base URL must contain a valid host");
  }
  const url = `${root}/v1/models`;

  const reqHeaders = new Headers();
  if (headers && typeof headers === "object" && !Array.isArray(headers)) {
    for (const [key, value] of Object.entries(headers)) {
      const cleanKey = key.trim();
      if (!cleanKey || typeof value !== "string" || !isUsableHeaderToken(cleanKey) || !isUsableHeaderToken(value)) {
        throw new DiscoveryInputError("Gateway custom headers contain invalid HTTP header characters");
      }
      try {
        reqHeaders.set(cleanKey, value);
      } catch {
        throw new DiscoveryInputError("Gateway custom headers contain an invalid header name or value");
      }
    }
  }
  if (typeof apiKey === "string" && apiKey.trim().length > 0) {
    const cleanKey = apiKey.trim();
    if (!isUsableHeaderToken(cleanKey)) {
      throw new DiscoveryInputError("API key contains invalid characters (whitespace or non-ASCII control characters)");
    }
    try {
      reqHeaders.set("authorization", `Bearer ${cleanKey}`);
    } catch {
      throw new DiscoveryInputError("API key cannot be serialized as an Authorization header");
    }
  }
  reqHeaders.set("accept", "application/json");

  const timeout = AbortSignal.timeout(timeoutMs);
  const boundedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: reqHeaders,
      signal: boundedSignal,
    });
  } catch (error) {
    if (signal?.aborted) throw new Error("Model discovery aborted");
    if (timeout.aborted) throw new Error(`Model discovery timed out after ${timeoutMs}ms`);
    throw new Error(`Failed to reach ${url}: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!response.ok) {
    try { await response.body?.cancel(); } catch {}
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Gateway rejected credentials (HTTP ${response.status})`);
    }
    throw new Error(`Gateway model list failed (HTTP ${response.status})`);
  }

  const rawText = await readBoundedText(response, MAX_RESPONSE_BYTES);
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`Gateway returned invalid JSON from ${url}`);
  }
  return parseDiscoveredModels(parsed, defaultApi);
}

function isLoopbackHostHeader(hostHeader) {
  if (typeof hostHeader !== "string" || hostHeader.trim().length === 0) return false;
  const value = hostHeader.trim().toLowerCase();
  const hostOnly = value.startsWith("[")
    ? value.slice(1, value.indexOf("]"))
    : value.split(":")[0];
  return hostOnly === "127.0.0.1" || hostOnly === "localhost" || hostOnly === "::1";
}

function isSameAuthorityOrigin(originHeader, hostHeader, secFetchSite) {
  if (typeof secFetchSite === "string" && secFetchSite.trim().toLowerCase() === "cross-site") {
    return false;
  }
  if (typeof hostHeader !== "string" || hostHeader.trim().length === 0) {
    return false;
  }
  // DSH Desktop's Electron protocol bridge (`forwardWebRequest` for `dsh-app://app`)
  // strips `Origin` and `Sec-Fetch-Site` before forwarding to the loopback Host.
  // Absent `Origin` is therefore allowed when `Host` is loopback and the DSH
  // session + `x-dsh-cc-use-discover` header checks pass; an explicit `Origin`
  // (including `""` or `"null"`) must still strictly match `Host`.
  if (originHeader === undefined) {
    return true;
  }
  if (typeof originHeader !== "string" || originHeader.trim().length === 0) {
    return false;
  }
  try {
    const parsedOrigin = new URL(originHeader.trim());
    if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") return false;
    const parsedHost = new URL(`${parsedOrigin.protocol}//${hostHeader.trim()}`);
    return parsedOrigin.host.toLowerCase() === parsedHost.host.toLowerCase();
  } catch {
    return false;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body, "utf8")),
    "cache-control": "no-store",
  });
  res.end(body);
}

async function readJsonBody(req) {
  return await new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      size += chunk.byteLength;
      if (size > MAX_REQUEST_BODY_BYTES) {
        fail(new DiscoveryInputError("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        const parsed = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new DiscoveryInputError("Request body must be a JSON object"));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new DiscoveryInputError("Invalid JSON request body"));
      }
    });
    req.on("error", fail);
  });
}

/**
 * Create a Node HTTP `(req, res)` handler for `webServer.register`, enforcing
 * DSH session authorization (when mounted), loopback Host + Origin checks
 * (allowing absent `Origin` for DSH Desktop's Electron request bridge while
 * strictly matching any attached `Origin`), and restricting stored-credential
 * lookups to already-configured plugin provider IDs only.
 */
export function createDiscoverRouteHandler({
  authorizeRequest,
  resolveStoredCredential,
  fetchImpl = globalThis.fetch,
} = {}) {
  return async function handleDiscover(req, res) {
    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "POST") {
      sendJson(res, 405, { ok: false, error: "Method not allowed" });
      return;
    }

    if (typeof authorizeRequest === "function") {
      const rejection = authorizeRequest(req);
      if (rejection) {
        sendJson(res, rejection, { ok: false, error: rejection === 401 ? "Unauthorized" : "Forbidden" });
        return;
      }
    }

    const hostHeader = req.headers?.host;
    if (!isLoopbackHostHeader(hostHeader) || !isSameAuthorityOrigin(req.headers?.origin, hostHeader, req.headers?.["sec-fetch-site"])) {
      sendJson(res, 403, { ok: false, error: "Forbidden origin" });
      return;
    }

    if (req.headers?.[DISCOVER_HEADER] !== "1") {
      sendJson(res, 403, { ok: false, error: "Missing discovery header" });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) });
      return;
    }

    const baseURL = typeof body?.baseURL === "string" ? body.baseURL.trim() : "";
    const defaultApi = typeof body?.defaultApi === "string" ? body.defaultApi.trim() : DEFAULT_API;
    const headers = body?.headers && typeof body.headers === "object" && !Array.isArray(body.headers) ? body.headers : {};
    const providerId = typeof body?.providerId === "string" ? body.providerId.trim() : "";

    let apiKey = typeof body?.apiKey === "string" && body.apiKey.trim().length > 0
      ? body.apiKey.trim()
      : undefined;

    if (!apiKey && providerId && typeof resolveStoredCredential === "function") {
      try {
        // Security: never accept an arbitrary client-supplied `apiKeyEnv`;
        // stored keys may only be resolved from an already-saved providerId.
        apiKey = await resolveStoredCredential({ providerId });
      } catch {
        // Proceed without key and let upstream reply HTTP 401 cleanly.
      }
    }

    try {
      const models = await discoverFromGateway({
        baseURL,
        apiKey,
        defaultApi,
        headers,
        fetchImpl,
      });
      sendJson(res, 200, { ok: true, models });
    } catch (error) {
      const status = error instanceof DiscoveryInputError ? 400 : 502;
      sendJson(res, status, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
