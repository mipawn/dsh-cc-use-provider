/**
 * Multi-protocol routing, base URL normalization, and reasoning-effort mapping
 * shared across host registration, model discovery, and tests.
 *
 * @module dsh-cc-use-provider/protocols
 */

import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";

export const ROUTE_PREFIX = "cc-use:";
export const DEFAULT_API = "openai-responses";
export const PROVIDER_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const SUPPORTED_APIS = [
  "openai-responses",
  "openai-completions",
  "anthropic-messages",
  "google-generative-ai",
];
export const THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];
export const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const DEFAULT_API_FACTORIES = {
  "openai-responses": openAIResponsesApi,
  "openai-completions": openAICompletionsApi,
  "anthropic-messages": anthropicMessagesApi,
  "google-generative-ai": googleGenerativeAIApi,
};

/**
 * Convert a clean plugin-local provider id (`deepseek`, `opencode-go`) into
 * the namespaced route registered on `ctx.llm` (`cc-use:deepseek`).
 */
export function routeKeyOf(id) {
  return `${ROUTE_PREFIX}${id}`;
}

/** Extract the clean provider id if a route uses `cc-use:` namespace. */
export function stripRoutePrefix(route) {
  if (typeof route !== "string") return "";
  return route.startsWith(ROUTE_PREFIX) ? route.slice(ROUTE_PREFIX.length) : route;
}

/** Derive a POSIX-safe credential reference name for a provider id. */
export function deriveKeyEnvName(id) {
  const stem = String(id ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return stem ? `CC_USE_${stem}_API_KEY` : "CC_USE_API_KEY";
}

/** Validate an http(s) URL string. */
export function isValidHttpUrl(value) {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Normalize a configured base URL for one target pi-ai protocol so users can
 * enter a plain gateway root (`http://127.0.0.1:12345`) or an SDK-style URL
 * (`.../v1` or `.../v1beta`) interchangeably.
 */
export function normalizeBaseUrlForApi(baseURL, api) {
  let trimmed = String(baseURL ?? "").trim().replace(/\/+$/, "");
  if (trimmed.length === 0) return "";

  if (api === "openai-completions" || api === "openai-responses") {
    const suffix = api === "openai-responses" ? "/responses" : "/chat/completions";
    if (trimmed.toLowerCase().endsWith(suffix)) {
      trimmed = trimmed.slice(0, -suffix.length).replace(/\/+$/, "");
    }
    trimmed = trimmed.replace(/\/v\d+beta$/i, "");
    return /\/v\d+$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
  }

  if (api === "anthropic-messages") {
    // Anthropic SDK appends `/v1/messages` itself.
    if (trimmed.toLowerCase().endsWith("/v1/messages")) {
      trimmed = trimmed.slice(0, -"/v1/messages".length).replace(/\/+$/, "");
    }
    trimmed = trimmed.replace(/\/v\d+beta$/i, "").replace(/\/v\d+$/i, "");
    return trimmed;
  }

  if (api === "google-generative-ai") {
    // Gemini client disables apiVersion when baseUrl is set, so `/v1beta` lives in baseUrl.
    if (trimmed.toLowerCase().endsWith("/models")) {
      trimmed = trimmed.slice(0, -"/models".length).replace(/\/+$/, "");
    }
    trimmed = trimmed.replace(/\/v\d+$/i, "");
    return /\/v\d+beta$/i.test(trimmed) ? trimmed : `${trimmed}/v1beta`;
  }

  return trimmed;
}

/**
 * Normalize a gateway URL to its bare root before appending `/v1/models`.
 */
export function normalizeDiscoveryRoot(baseURL) {
  let trimmed = String(baseURL ?? "").trim().replace(/\/+$/, "");
  if (trimmed.length === 0) return "";
  for (const suffix of ["/v1/models", "/v1beta/models", "/chat/completions", "/responses", "/v1/messages", "/models"]) {
    if (trimmed.toLowerCase().endsWith(suffix)) {
      trimmed = trimmed.slice(0, -suffix.length).replace(/\/+$/, "");
    }
  }
  return trimmed.replace(/\/v\d+(?:beta)?$/i, "");
}

/**
 * Convert `reasoningEfforts` (list, effort->wire dict, or `false`) into
 * pi-ai `{ reasoning, thinkingLevelMap }` semantics matching `dsh-llm-pi-ai`.
 */
export function resolveReasoning(efforts) {
  if (efforts === undefined || efforts === false || efforts === null) {
    return { reasoning: false };
  }

  let dict;
  if (Array.isArray(efforts)) {
    const clean = efforts
      .map((item) => (typeof item === "string" ? item.trim().toLowerCase() : ""))
      .filter((level) => THINKING_LEVELS.includes(level));
    if (!clean.some((level) => level !== "off")) {
      return { reasoning: false };
    }
    dict = {};
    for (const level of clean) {
      dict[level] = level === "off" ? null : level;
    }
  } else if (typeof efforts === "object") {
    dict = efforts;
  } else {
    return { reasoning: false };
  }

  const hasReasoningLevel = THINKING_LEVELS.some(
    (level) => level !== "off" && dict[level] !== undefined && dict[level] !== null,
  );
  if (!hasReasoningLevel) {
    return { reasoning: false };
  }

  const thinkingLevelMap = {};
  for (const level of THINKING_LEVELS) {
    const wire = dict[level];
    if (wire === undefined) {
      thinkingLevelMap[level] = null;
    } else if (typeof wire === "string" && wire.length > 0) {
      thinkingLevelMap[level] = wire;
    }
    // `off: null` stays omitted so pi-ai treats `off` as supported-without-wire-field.
  }

  return { reasoning: true, thinkingLevelMap };
}

/**
 * Build a pi-ai Provider that dynamically routes each request according to
 * `model.api` instead of forcing every model on one route through one protocol.
 */
export function createMultiProtocolProvider({
  routeId,
  displayName,
  baseURL,
  models,
  apiFactories = DEFAULT_API_FACTORIES,
}) {
  const protocolCache = new Map();
  const resolveProtocol = (api) => {
    let instance = protocolCache.get(api);
    if (instance !== undefined) return instance;
    const factory = apiFactories[api];
    if (typeof factory !== "function") {
      throw new Error(`dsh-cc-use-provider: unsupported wire protocol "${String(api)}"`);
    }
    instance = factory();
    protocolCache.set(api, instance);
    return instance;
  };

  const auth = {
    apiKey: {
      name: displayName,
      resolve: ({ credential }) => Promise.resolve({
        auth: credential?.key === undefined ? {} : { apiKey: credential.key },
        source: displayName,
      }),
    },
  };

  return {
    id: routeId,
    name: displayName,
    ...(typeof baseURL === "string" && baseURL.length > 0 ? { baseUrl: baseURL } : {}),
    auth,
    getModels: () => models,
    stream: (model, context, options) => resolveProtocol(model.api).stream(model, context, options),
    streamSimple: (model, context, options) => resolveProtocol(model.api).streamSimple(model, context, options),
  };
}
