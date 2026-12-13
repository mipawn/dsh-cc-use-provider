/**
 * Host entry point for `dsh-cc-use-provider`.
 *
 * Registers multi-protocol provider routes (`cc-use:<id>`) backed by the
 * official `PiAiAdapter` from `@deepseek-ai/dsh-llm-pi-ai`, dynamically inherits
 * `PiAiAdapter` profile defaults from the host's `Config` schema, and attaches
 * `opencode-go` / session-ID header injection on `llm-pi-ai/request-headers`.
 *
 * @module dsh-cc-use-provider
 */

import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import z from "@deepseek-ai/schemastery";
import {
  LlmError,
  RetryPolicySchema,
  resolveImageAttachmentAccess,
  resolveRetryPolicy,
} from "@deepseek-ai/dsh-llm";
import { Config as PiAiConfig, PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import {
  credentialKey,
  credentialKeyId,
  credentialKeyScope,
  credentialRef,
  isCredentialKeySegment,
  isCredentialRefName,
} from "@deepseek-ai/dsh-credentials";
import { launchEnvironmentOf } from "@deepseek-ai/dsh-launch-environment";
import {
  DEFAULT_API,
  NO_COST,
  PROVIDER_ID_RE,
  SUPPORTED_APIS,
  THINKING_LEVELS,
  createMultiProtocolProvider,
  deriveKeyEnvName,
  isValidHttpUrl,
  normalizeBaseUrlForApi,
  resolveReasoning,
  routeKeyOf,
} from "./protocols.js";
import {
  DEFAULT_HEADER_NAMES,
  VALID_SCOPES,
  createSessionHeaderListener,
  normalizeSessionHeaderConfig,
} from "./session-header.js";

export const name = "llm-cc-use";
export const inject = ["llm"];

const NS = "llm-cc-use";
const RECORD_SCOPE = "llm-cc-use";
const DEFAULT_CONTEXT_WINDOW = 200_000;
const DEFAULT_MAX_TOKENS = 64_000;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const LEGAL_API_KEY_RE = /^[\x21-\x7E]+$/;

const FALLBACK_PROFILE_DEFAULTS = {
  streamIdleTimeoutMs: DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  maxRequestImageBytes: 20 * 1024 * 1024,
  maxRequestImages: 50,
  imageOffloadCountQuantum: 10,
  requestImageBudgetCount: 20,
  requestImagePixelBudget: 2048 * 2048,
};

const CompatSchema = z.dict(z.any());

const ReasoningEffortsSchema = z.union([
  z.const(false),
  z.array(z.union(THINKING_LEVELS)),
  z.dict(z.union([z.string(), z.const(null)]), z.union(THINKING_LEVELS)),
]);

const ModelSchema = z.object({
  id: z.string().required(),
  name: z.string(),
  api: z.union(SUPPORTED_APIS),
  baseURL: z.string(),
  contextWindow: z.number().step(1).min(1),
  maxTokens: z.number().step(1).min(1),
  input: z.array(z.union(["text", "image"])),
  reasoningEfforts: ReasoningEffortsSchema,
  headers: z.dict(z.string()),
  compat: CompatSchema,
});

const ProviderSchema = z.object({
  displayName: z.string(),
  baseURL: z.string(),
  apiKeyEnv: z.string().role("credential-ref"),
  defaultApi: z.union(SUPPORTED_APIS).default(DEFAULT_API),
  defaultContextWindow: z.number().step(1).min(1).default(DEFAULT_CONTEXT_WINDOW),
  defaultMaxTokens: z.number().step(1).min(1).default(DEFAULT_MAX_TOKENS),
  defaultInput: z.array(z.union(["text", "image"])).default(["text"]),
  headers: z.dict(z.string()),
  opencodeHeaders: z.boolean().default(false),
  compat: CompatSchema,
  models: z.array(ModelSchema).default([]),
  reasoning: z.union(THINKING_LEVELS),
  cacheRetention: z.union(["none", "short", "long"]),
  transport: z.union(["sse", "websocket", "websocket-cached", "auto"]),
  timeoutMs: z.natural(),
  streamIdleTimeoutMs: z.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS).default(DEFAULT_STREAM_IDLE_TIMEOUT_MS),
  retryPolicy: RetryPolicySchema,
});

const SessionHeaderSchema = z.object({
  enabled: z.boolean().default(true),
  headerName: z.string(),
  headerNames: z.array(z.string()),
  staticHeaders: z.dict(z.string()).default({}),
  overwrite: z.boolean().default(false),
  scope: z.union(VALID_SCOPES).default("all"),
  providers: z.array(z.string()).default([]),
});

export const Config = z.object({
  providers: z.dict(ProviderSchema).default({}).volatile(),
  sessionHeader: SessionHeaderSchema.default({
    enabled: true,
    headerNames: [...DEFAULT_HEADER_NAMES],
    staticHeaders: {},
    overwrite: false,
    scope: "all",
    providers: [],
  }).volatile(),
});

/**
 * Introspect numeric profile defaults from `@deepseek-ai/dsh-llm-pi-ai`'s
 * `Config` schema so new adapter fields (e.g. `requestImageBudgetCount`) are
 * picked up automatically across DSH upgrades.
 */
export function readPiAiProfileDefaults(piAiConfig = PiAiConfig) {
  const defaults = { ...FALLBACK_PROFILE_DEFAULTS };
  try {
    let schema = piAiConfig?.dict?.providers;
    let depth = 0;
    while (schema && schema.type !== "object" && schema.inner && depth < 6) {
      schema = schema.inner;
      depth += 1;
    }
    if (typeof schema === "function") {
      const sample = schema({});
      if (sample && typeof sample === "object") {
        for (const [key, value] of Object.entries(sample)) {
          if (key === "defaultContextWindow" || key === "defaultMaxTokens") continue;
          if (typeof value === "number" && Number.isFinite(value) && value > 0) {
            defaults[key] = value;
          }
        }
      }
    }
  } catch {
    // Fall back to safe static defaults if host schema introspection changes.
  }
  if (defaults.imageOffloadCountQuantum > defaults.maxRequestImages) {
    defaults.imageOffloadCountQuantum = defaults.maxRequestImages;
  }
  return defaults;
}

function validateApiKey(raw, ref) {
  const value = String(raw ?? "").trim();
  if (value.length === 0) {
    throw new LlmError(`llm-cc-use: credential ${ref} is blank`, "INVALID_CREDENTIAL");
  }
  if (!LEGAL_API_KEY_RE.test(value)) {
    throw new LlmError(
      `llm-cc-use: credential ${ref} contains characters no HTTP header can carry`,
      "INVALID_CREDENTIAL",
    );
  }
  return value;
}

function validateHeaders(label, headers) {
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (!key.trim()) {
      throw new Error(`llm-cc-use: ${label} has an empty header name`);
    }
    try {
      new Headers([[key, value]]);
    } catch {
      throw new Error(`llm-cc-use: ${label} has an invalid header "${key}"`);
    }
  }
}

function buildCompat(routeCompat, modelCompat) {
  const merged = {
    ...(routeCompat && typeof routeCompat === "object" ? routeCompat : {}),
    ...(modelCompat && typeof modelCompat === "object" ? modelCompat : {}),
  };
  return Object.keys(merged).length > 0 ? { compat: merged } : {};
}

function buildModelHeaders(providerId, modelId, rawHeaders) {
  if (!rawHeaders || typeof rawHeaders !== "object") return {};
  validateHeaders(`model "${modelId}" on provider "${providerId}"`, rawHeaders);
  return Object.keys(rawHeaders).length > 0 ? { headers: { ...rawHeaders } } : {};
}

function toPiCredential(record) {
  if (record === undefined) return undefined;
  if (record.kind === "api-key") {
    return {
      type: "api_key",
      ...(record.key === undefined ? {} : { key: record.key }),
      ...(record.env === undefined ? {} : { env: { ...record.env } }),
    };
  }
  return record.payload;
}

function toRecord(credential) {
  if (credential?.type === "api_key") {
    return {
      kind: "api-key",
      ...(credential.key === undefined ? {} : { key: credential.key }),
      ...(credential.env === undefined ? {} : { env: { ...credential.env } }),
    };
  }
  return { kind: "grant", payload: credential };
}

function createCredentialStore(ctx) {
  const writable = () => {
    const store = ctx.get("credentials");
    if (store === undefined) {
      throw new LlmError("llm-cc-use: no credentials service is mounted", "NO_CREDENTIAL_STORE");
    }
    return store;
  };
  return {
    async read(providerId) {
      const store = ctx.get("credentials");
      if (store === undefined || !isCredentialKeySegment(providerId) || typeof store.readRecord !== "function") {
        return undefined;
      }
      return toPiCredential(await store.readRecord(credentialKey(RECORD_SCOPE, providerId)));
    },
    async list() {
      const store = ctx.get("credentials");
      if (store === undefined || typeof store.listRecords !== "function") return [];
      const records = await store.listRecords();
      return records
        .filter((entry) => credentialKeyScope(entry.key) === RECORD_SCOPE)
        .map((entry) => ({
          providerId: credentialKeyId(entry.key),
          type: entry.kind === "api-key" ? "api_key" : "oauth",
        }));
    },
    async modify(providerId, mutate) {
      if (!isCredentialKeySegment(providerId)) {
        throw new LlmError(
          `llm-cc-use: provider id "${providerId}" cannot address a stored credential record`,
          "UNSTORABLE_PROVIDER_ID",
        );
      }
      return toPiCredential(await writable().modifyRecord(credentialKey(RECORD_SCOPE, providerId), async (current) => {
        const next = await mutate(toPiCredential(current));
        return next === undefined ? undefined : toRecord(next);
      }));
    },
    async delete(providerId) {
      if (!isCredentialKeySegment(providerId)) return;
      await writable().deleteRecord(credentialKey(RECORD_SCOPE, providerId));
    },
  };
}

function createAuthContext(ctx) {
  return {
    async env(envName) {
      if (isCredentialRefName(envName)) {
        const hit = await ctx.get("credentials")?.resolve(credentialRef(envName));
        if (hit !== undefined) return hit.value;
      }
      return launchEnvironmentOf(ctx).get(envName)?.value;
    },
    async fileExists(filePath) {
      const expanded = filePath.startsWith("~/") || filePath === "~"
        ? resolve(homedir(), filePath.slice(1).replace(/^\//, ""))
        : filePath;
      try {
        await access(expanded);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * Resolve configured providers into `PiAiAdapter`-compatible profile entries,
 * keyed by `cc-use:<id>`. Individual invalid providers carry `catalogError`
 * rather than crashing unrelated routes.
 */
export function resolvePluginProfiles(rawProviders, apiFactories) {
  const resolved = new Map();
  const entries = Object.entries(rawProviders ?? {});
  const hostDefaults = readPiAiProfileDefaults();

  for (const [id, source] of entries) {
    if (!source || typeof source !== "object") continue;
    const routeId = routeKeyOf(id);
    const displayName = typeof source.displayName === "string" && source.displayName.trim().length > 0
      ? source.displayName.trim()
      : id;

    let catalogError;
    let retryPolicy;
    let resolvedApiKeyEnv;
    let effectiveDefaultApi = DEFAULT_API;
    const configuredMaxTokens = new Map();
    const modelErrors = new Map();
    const models = [];

    try {
      retryPolicy = resolveRetryPolicy(source.retryPolicy, `llm-cc-use: provider "${id}" retryPolicy`);

      if (!PROVIDER_ID_RE.test(id)) {
        throw new Error(`Provider id "${id}" must match /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/`);
      }
      if (!isValidHttpUrl(source.baseURL)) {
        throw new Error(`Provider "${id}" needs an http:// or https:// baseURL`);
      }
      validateHeaders(`provider "${id}"`, source.headers);

      const apiKeyEnvRaw = typeof source.apiKeyEnv === "string" && source.apiKeyEnv.trim().length > 0
        ? source.apiKeyEnv.trim()
        : deriveKeyEnvName(id);
      resolvedApiKeyEnv = credentialRef(apiKeyEnvRaw);

      effectiveDefaultApi = SUPPORTED_APIS.includes(source.defaultApi) ? source.defaultApi : DEFAULT_API;
      const defaultCtx = Number.isInteger(source.defaultContextWindow) && source.defaultContextWindow > 0
        ? source.defaultContextWindow
        : DEFAULT_CONTEXT_WINDOW;
      const defaultMax = Number.isInteger(source.defaultMaxTokens) && source.defaultMaxTokens > 0
        ? source.defaultMaxTokens
        : DEFAULT_MAX_TOKENS;
      const defaultInput = Array.isArray(source.defaultInput) && source.defaultInput.length > 0
        ? [...source.defaultInput]
        : ["text"];

      const seenModels = new Set();
      for (const item of source.models ?? []) {
        const modelId = typeof item?.id === "string" ? item.id.trim() : "";
        if (!modelId) {
          throw new Error(`Provider "${id}" contains a model with an empty id`);
        }
        if (seenModels.has(modelId)) {
          throw new Error(`Provider "${id}" lists model "${modelId}" more than once`);
        }
        seenModels.add(modelId);

        const api = SUPPORTED_APIS.includes(item.api) ? item.api : effectiveDefaultApi;
        const modelBaseRaw = typeof item.baseURL === "string" && item.baseURL.trim().length > 0
          ? item.baseURL
          : source.baseURL;
        if (!isValidHttpUrl(modelBaseRaw)) {
          throw new Error(`Model "${modelId}" on provider "${id}" has an invalid baseURL`);
        }
        const baseUrl = normalizeBaseUrlForApi(modelBaseRaw, api);
        const contextWindow = Number.isInteger(item.contextWindow) && item.contextWindow > 0
          ? item.contextWindow
          : defaultCtx;
        const maxTokens = Number.isInteger(item.maxTokens) && item.maxTokens > 0
          ? item.maxTokens
          : defaultMax;
        if (item.maxTokens !== undefined) {
          configuredMaxTokens.set(modelId, maxTokens);
        }
        const input = Array.isArray(item.input) && item.input.length > 0
          ? [...new Set(item.input.filter((m) => m === "text" || m === "image"))]
          : [...defaultInput];
        if (!input.includes("text")) input.unshift("text");

        const reasoning = resolveReasoning(item.reasoningEfforts);
        models.push({
          id: modelId,
          name: typeof item.name === "string" && item.name.trim().length > 0 ? item.name.trim() : modelId,
          api,
          provider: routeId,
          baseUrl,
          input,
          cost: NO_COST,
          contextWindow,
          maxTokens,
          ...reasoning,
          ...buildModelHeaders(id, modelId, item.headers),
          ...buildCompat(source.compat, item.compat),
        });
      }

      if (models.length === 0) {
        catalogError = `Provider "${id}" has no models configured yet`;
      }
    } catch (error) {
      catalogError = error instanceof Error ? error.message : String(error);
      retryPolicy ??= resolveRetryPolicy(undefined, `llm-cc-use: provider "${id}" retryPolicy`);
    }

    const piProvider = catalogError === undefined
      ? createMultiProtocolProvider({
        routeId,
        displayName,
        baseURL: normalizeBaseUrlForApi(source.baseURL, effectiveDefaultApi),
        models,
        apiFactories,
      })
      : undefined;

    resolved.set(routeId, {
      ...hostDefaults,
      id,
      provider: routeId,
      displayName,
      baseURL: source.baseURL,
      ...(resolvedApiKeyEnv !== undefined ? { apiKeyEnv: resolvedApiKeyEnv } : {}),
      headers: source.headers ? { ...source.headers } : undefined,
      opencodeHeaders: source.opencodeHeaders === true,
      ...(THINKING_LEVELS.includes(source.reasoning) ? { reasoning: source.reasoning } : {}),
      ...(source.cacheRetention !== undefined ? { cacheRetention: source.cacheRetention } : {}),
      ...(source.transport !== undefined ? { transport: source.transport } : {}),
      ...(source.timeoutMs !== undefined ? { timeoutMs: source.timeoutMs } : {}),
      streamIdleTimeoutMs: source.streamIdleTimeoutMs ?? hostDefaults.streamIdleTimeoutMs,
      retryPolicy,
      configuredMaxTokens,
      modelErrors,
      ...(piProvider ? { piProvider } : {}),
      ...(catalogError ? { catalogError } : {}),
    });
  }

  return resolved;
}

function deepSnapshotEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Cordis plugin entrypoint.
 */
export function apply(ctx, config) {
  const settingsNs = ctx.fiber.entry?.options.id ?? NS;
  let lastRawProviders;
  let memoizedProfiles = new Map();

  const profiles = () => {
    const raw = config.providers.get();
    if (raw === lastRawProviders) return memoizedProfiles;
    lastRawProviders = raw;
    memoizedProfiles = resolvePluginProfiles(structuredClone(raw));
    return memoizedProfiles;
  };

  profiles();

  const currentSessionHeaderConfig = () => normalizeSessionHeaderConfig(config.sessionHeader.get());
  const ownedRouteSet = () => new Set(profiles().keys());
  const opencodeRouteSet = () =>
    new Set(
      [...profiles().entries()]
        .filter(([, profile]) => profile.opencodeHeaders)
        .map(([routeId]) => routeId),
    );

  ctx.on(
    "llm-pi-ai/request-headers",
    createSessionHeaderListener(currentSessionHeaderConfig, ownedRouteSet, opencodeRouteSet),
  );

  const resolveApiKey = async (providerRoute, profile) => {
    const ref = profile.apiKeyEnv;
    if (!ref) return undefined;
    const credentials = ctx.get("credentials");
    const hit = credentials !== undefined
      ? (await credentials.resolve(ref))?.value
      : launchEnvironmentOf(ctx).get(ref)?.value;
    if (hit !== undefined && hit.length > 0) {
      return validateApiKey(hit, ref);
    }
    throw new LlmError(
      `llm-cc-use: missing credential ${ref} for provider "${profile.displayName || providerRoute}"`,
      "MISSING_CREDENTIAL",
    );
  };

  const adapter = new PiAiAdapter({
    profiles,
    resolveApiKey,
    auth: {
      credentials: createCredentialStore(ctx),
      authContext: createAuthContext(ctx),
    },
    prepareHeaders: (request, headers) =>
      ctx.waterfall("llm-pi-ai/request-headers", request, headers, () => headers),
    resolveAttachments: () => ctx.get("attachments"),
    resolveImageAccess: (attachments, ref) =>
      resolveImageAttachmentAccess(attachments, (hostPath) => ctx.get("fs")?.processPathFromHostPath(hostPath), ref),
    onReplayDegrade: ({ provider, model, reason }) => {
      ctx.logger.warn(`llm-cc-use: replay degraded for "${provider}/${model}" (${reason})`);
    },
    onThinkingOmitted: ({ provider, model, count }) => {
      ctx.logger.debug(`llm-cc-use: omitted stale thinking from ${count} message(s) on "${provider}/${model}"`);
    },
  });

  let directoryHandle;
  let directoryFacts;
  let registrationHandle;
  let registrationFacts;
  let activeOwnedRoutes = new Set();
  let activeDirectoryRoutes = new Set();

  const externalOccupiedRoutes = (ownSet) => {
    const taken = new Set();
    try {
      for (const item of ctx.llm.listProviders?.() ?? []) {
        if (item?.id && !ownSet.has(item.id)) taken.add(item.id);
      }
    } catch {}
    return taken;
  };

  const externalDeclaredDirectoryRoutes = (ownSet) => {
    const taken = new Set();
    try {
      for (const item of ctx.llm.listConfigurableProviders?.() ?? []) {
        if (item?.provider && !ownSet.has(item.provider)) taken.add(item.provider);
      }
    } catch {}
    return taken;
  };

  const ensureDirectory = () => {
    const map = profiles();
    const external = externalDeclaredDirectoryRoutes(activeDirectoryRoutes);
    const entries = [];
    for (const [routeId, profile] of map) {
      if (!profile.id) continue;
      if (external.has(routeId)) {
        ctx.logger.warn(`llm-cc-use: skipping directory entry "${routeId}" because another plugin already claims it`);
        continue;
      }
      entries.push({
        provider: routeId,
        displayName: profile.displayName,
        settingsNs,
        settingsPath: ["providers", profile.id],
        declared: true,
        ...(profile.baseURL ? { defaultBaseURL: profile.baseURL } : {}),
        ...(profile.catalogError ? { error: profile.catalogError } : {}),
      });
    }
    if (deepSnapshotEqual(entries, directoryFacts)) return;
    if (entries.length === 0) {
      if (directoryHandle !== undefined) {
        directoryHandle();
        directoryHandle = undefined;
      }
      activeDirectoryRoutes = new Set();
      directoryFacts = entries;
      return;
    }
    if (directoryHandle === undefined) {
      directoryHandle = ctx.llm.registerConfigurableProviders(entries);
    } else {
      directoryHandle.replace(entries);
    }
    activeDirectoryRoutes = new Set(entries.map((entry) => entry.provider));
    directoryFacts = entries;
  };

  const ensureRegistration = () => {
    const map = profiles();
    const external = externalOccupiedRoutes(activeOwnedRoutes);
    const routes = [];
    const facts = [];
    for (const [routeId, profile] of map) {
      if (!profile.id) continue;
      if (external.has(routeId)) {
        ctx.logger.warn(`llm-cc-use: skipping route "${routeId}" because another adapter already registered it`);
        continue;
      }
      if (!profile.piProvider) continue;
      routes.push(routeId);
      facts.push({
        provider: routeId,
        displayName: profile.displayName,
        retryPolicy: profile.retryPolicy,
      });
    }
    if (deepSnapshotEqual(facts, registrationFacts)) return;
    if (routes.length === 0) {
      if (registrationHandle !== undefined) {
        registrationHandle();
        registrationHandle = undefined;
      }
      activeOwnedRoutes = new Set();
      registrationFacts = facts;
      return;
    }
    if (registrationHandle === undefined) {
      registrationHandle = ctx.llm.registerAdapter(routes, adapter);
    } else {
      registrationHandle.replace(routes);
    }
    activeOwnedRoutes = new Set(routes);
    registrationFacts = facts;
  };

  ensureRegistration();
  ensureDirectory();

  ctx.on("loader/volatile-update", () => {
    try {
      ensureRegistration();
      ensureDirectory();
    } catch (error) {
      ctx.logger.error("llm-cc-use: failed to refresh routes after configuration update");
      ctx.logger.error(error);
    }
  });
}
