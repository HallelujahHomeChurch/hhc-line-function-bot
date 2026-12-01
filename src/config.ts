import { loadBookingRelays } from "./transport/line/booking-relay.js";
import { readAssetWorkloadAuth } from "./clients/asset-workload.js";
import { validateInternalServiceOrigin } from "./clients/internal-origin.js";
import { recoveryCutoff } from "./application/recovery/redis-recovery.js";
import { CAPABILITY_NAMES } from "./capabilities/names.js";
import type { CapabilityName } from "./capabilities/names.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import { assertCanonicalWebhookPath } from "./profile-path.js";
import { readTimeZone } from "./time-zone.js";
import { providerCapabilities } from "./llm/provider-metadata.js";
import { normalizeProviderPolicy } from "./llm/provider-policy.js";
import { MODEL_PROVIDER_LANE_NAMES, MODEL_PROVIDER_NAMES } from "./types.js";
import { DEFAULT_MEETING_REFERENCES } from "./schedules/occurrence-policy.js";
import { DEFAULT_SCHEDULE_DOMAINS } from "./schedules/domain-registry.js";
import {
  AZURE_OPENAI_EMBEDDING_API_VERSION,
  AZURE_OPENAI_EMBEDDING_DEPLOYMENT,
  AZURE_OPENAI_EMBEDDING_DIMENSIONS,
  AZURE_OPENAI_EMBEDDING_MODEL
} from "./clients/azure-openai-embedding.js";
import type {
  AppConfig,
  DatabaseConfig,
  GraphConfig,
  KnowledgeConfig,
  ModelProviderName,
  NotionConfig,
  ProviderPolicy,
  SmallTalkConfig,
  SmallTalkPromptingConfig
} from "./types.js";

const providerLanePolicySchema = z.object({
  primary: z.enum(MODEL_PROVIDER_NAMES).optional(),
  fallback: z.enum(MODEL_PROVIDER_NAMES).optional()
});

const smallTalkPromptingSchema = z.object({
  personaPrompt: z.string().trim().min(1).max(2000).optional(),
  conversationRulesPrompt: z.string().trim().min(1).max(2000).optional(),
  safetyRulesPrompt: z.string().trim().min(1).max(2000).optional(),
  formatRulesPrompt: z.string().trim().min(1).max(2000).optional()
});

const environmentReferenceSchema = z
  .string()
  .trim()
  .regex(/^[A-Z][A-Z0-9_]*$/u, "Environment reference must be an uppercase variable name");

const accountLinkPresentationSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    lineIdEnv: environmentReferenceSchema,
    providerIdEnv: environmentReferenceSchema
  })
  .strict();

const agentPromptFilesSchema = z
  .object({
    provider: z.enum(MODEL_PROVIDER_NAMES).default("deepseek"),
    model: z.string().trim().min(1).max(128).optional(),
    summaryModel: z.string().trim().min(1).max(128).optional(),
    reasoningEffort: z.literal("none").optional(),
    fallback: z
      .object({
        provider: z.literal("deepseek"),
        model: z.string().trim().min(1).max(128),
        summaryModel: z.string().trim().min(1).max(128)
      })
      .strict()
      .optional(),
    personaFile: z.string().regex(/^agents\/[a-z0-9_-]+\/PERSONA\.md$/u),
    memoryPolicyFile: z.string().regex(/^agents\/[a-z0-9_-]+\/MEMORY\.md$/u)
  })
  .strict();

const meetingReferenceSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    aliases: z.array(z.string().trim().min(1).max(100)).min(1)
  })
  .strict();

const schedulePolicySchema = z
  .object({
    meetingReferences: z.array(meetingReferenceSchema).min(1),
    domains: z
      .array(
        z.object({
          key: z
            .string()
            .trim()
            .regex(/^[a-z][a-z0-9_]*$/u)
            .max(80),
          displayName: z.string().trim().min(1).max(80),
          aliases: z.array(z.string().trim().min(1).max(80)).min(1),
          routingHints: z.array(z.string().trim().min(1).max(80)).default([]),
          schemaVersion: z.number().int().positive(),
          inputSchema: z.enum(["assignment_rows_v1", "family_rotation_v1"]),
          occurrencePolicy: z.string().trim().min(1).max(80),
          binding: z.discriminatedUnion("kind", [
            z.object({
              kind: z.literal("canonical"),
              sourceKeys: z.array(z.string().trim().min(1).max(100)).min(1),
              allowLiveFallback: z.boolean().default(false)
            }),
            z.object({
              kind: z.literal("saved_schedule"),
              scheduleType: z
                .string()
                .trim()
                .regex(/^[a-z][a-z0-9_]*$/u)
                .max(80)
            })
          ]),
          origins: z.array(z.enum(["notion", "line"])).min(1),
          writePolicy: z.object({
            mode: z.enum(["read_only", "replace_add"]),
            allowedOperations: z.array(z.enum(["replace", "add_entry"]))
          }),
          priority: z.number().int().min(0).max(1000),
          revision: z.string().trim().min(1).max(80),
          freshnessPolicy: z.object({
            maxAgeSeconds: z.number().int().positive(),
            staleBehavior: z.enum(["reject", "allow_with_notice"])
          })
        })
      )
      .min(1)
      .default(DEFAULT_SCHEDULE_DOMAINS)
  })
  .superRefine(({ meetingReferences, domains }, ctx) => {
    const keys = new Set<string>();
    const aliases = new Set<string>();
    for (const [index, window] of meetingReferences.entries()) {
      if (keys.has(window.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["meetingReferences", index, "key"],
          message: "Duplicate meeting reference key"
        });
      }
      keys.add(window.key);
      for (const alias of window.aliases) {
        const normalized = alias.normalize("NFKC").trim().toLocaleLowerCase("zh-TW");
        if (aliases.has(normalized)) {
          ctx.addIssue({
            code: "custom",
            path: ["meetingReferences", index, "aliases"],
            message: "Duplicate meeting reference alias"
          });
        }
        aliases.add(normalized);
      }
    }
    const domainKeys = new Set<string>();
    for (const [index, domain] of domains.entries()) {
      if (domainKeys.has(domain.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["domains", index, "key"],
          message: "Duplicate schedule domain key"
        });
      }
      domainKeys.add(domain.key);
      if (domain.writePolicy.mode === "read_only" && domain.writePolicy.allowedOperations.length) {
        ctx.addIssue({
          code: "custom",
          path: ["domains", index, "writePolicy"],
          message: "Read-only domains cannot allow writes"
        });
      }
    }
  });

const profileSchema = z.object({
  name: z
    .string()
    .min(1)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, {
      message: "Profile name must use lowercase letters, numbers, dash, or underscore"
    }),
  webhookPath: z.string().startsWith("/"),
  identityLine: z.string().trim().min(1).max(120).default("我是小哈，家教會的小幫手。"),
  channelSecret: z.string().min(1).optional(),
  channelSecretEnv: z.string().trim().min(1).optional(),
  channelAccessToken: z.string().min(1).optional(),
  channelAccessTokenEnv: z.string().trim().min(1).optional(),
  allowDirectUser: z.boolean().default(false),
  allowRooms: z.boolean().default(false),
  allowedMessageTypes: z.array(z.string()).default(["text"]),
  groupRequireWakeWord: z.boolean().default(true),
  wakeKeywords: z.array(z.string()).default([]),
  acceptMention: z.boolean().default(true),
  enabledFunctions: z.array(z.enum(CAPABILITY_NAMES)).default([]),
  permissionRequiredFunctions: z.array(z.enum(CAPABILITY_NAMES)).optional(),
  accountLink: accountLinkPresentationSchema.optional(),
  adminDirectOnly: z.boolean().default(true),
  directAccessPolicy: z.enum(["managed", "public", "blocked"]).optional(),
  groupAccessPolicy: z.enum(["managed", "blocked"]).optional(),
  registration: z
    .object({
      enabled: z.boolean().default(false)
    })
    .default({ enabled: false }),
  agent: agentPromptFilesSchema.optional(),
  smallTalk: z
    .object({
      mode: z.enum(["template", "llm"]).default("template"),
      maxChars: z.number().int().min(20).max(120).default(80),
      personaPrompt: z.string().trim().min(1).max(2000).optional(),
      prompting: smallTalkPromptingSchema.optional()
    })
    .default({ mode: "template", maxChars: 80 }),
  allowedProviders: z.array(z.enum(MODEL_PROVIDER_NAMES)).optional(),
  allowSubscriptionProviders: z.boolean().default(false),
  providerPolicy: z
    .partialRecord(z.enum(MODEL_PROVIDER_LANE_NAMES), providerLanePolicySchema)
    .optional(),
  schedulePolicy: schedulePolicySchema.default({
    meetingReferences: DEFAULT_MEETING_REFERENCES,
    domains: DEFAULT_SCHEDULE_DOMAINS
  }),
  generalAgent: z
    .object({
      enabled: z.boolean().default(false),
      conversationWindowSeconds: z.number().int().min(10).max(900).default(60)
    })
    .default({ enabled: false, conversationWindowSeconds: 60 }),
  longRunningJobs: z
    .object({
      enabled: z.boolean().default(false),
      inlineReplyTimeoutMs: z.number().int().min(500).max(20_000).default(4000),
      resultTtlMinutes: z.number().int().min(1).max(1440).default(30)
    })
    .default({ enabled: false, inlineReplyTimeoutMs: 4000, resultTtlMinutes: 30 })
});

export interface CatalogSyncConfig {
  profiles: Array<{ name: string }>;
  database: DatabaseConfig;
  graph?: GraphConfig;
  notion?: NotionConfig;
  knowledge?: KnowledgeConfig;
}

export function loadCatalogSyncConfigFromEnv(env: NodeJS.ProcessEnv): CatalogSyncConfig {
  const parsedProfiles = JSON.parse(readProfilesJson(env)) as unknown;
  if (!Array.isArray(parsedProfiles)) {
    throw new Error("PROFILE_CONFIG_PATH must contain a JSON array");
  }
  assertNoLegacyProfileFields(parsedProfiles);
  const profiles = z.array(profileSchema).min(1).parse(parsedProfiles);
  assertProfileFunctionPolicy(profiles);
  for (const profile of profiles) {
    assertCanonicalWebhookPath(profile.name, profile.webhookPath);
  }
  assertUniqueValues(
    profiles.map((profile) => profile.webhookPath),
    "Duplicate profile webhookPath"
  );
  assertCompleteGroup(env, graphRequiredKeys, "Incomplete Graph configuration");
  assertCompleteGroup(env, notionRequiredKeys, "Incomplete Notion configuration");
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for catalog sync");
  }

  return {
    profiles: profiles.map(({ name }) => ({ name })),
    database: { url: databaseUrl, ssl: readBool(env.DATABASE_SSL, false) },
    ...loadCatalogSyncDependencies(env)
  };
}

export function loadConfigFromEnv(env: NodeJS.ProcessEnv): AppConfig {
  assertNoRetiredLocalModelRuntimeSettings(env);
  const profilesJson = readProfilesJson(env);
  const parsedProfiles = JSON.parse(profilesJson) as unknown;
  if (!Array.isArray(parsedProfiles)) {
    throw new Error("PROFILE_CONFIG_PATH must contain a JSON array");
  }
  assertNoLegacyProfileFields(parsedProfiles);
  const profiles = z.array(profileSchema).min(1).parse(parsedProfiles);
  assertProfileFunctionPolicy(profiles);
  if (env.NODE_ENV === "production") {
    assertProductionSafeProfiles(profiles);
  }
  for (const profile of profiles) {
    assertCanonicalWebhookPath(profile.name, profile.webhookPath);
  }
  assertUniqueValues(
    profiles.map((profile) => profile.webhookPath),
    "Duplicate profile webhookPath"
  );
  assertCompleteGroup(env, graphRequiredKeys, "Incomplete Graph configuration");
  assertCompleteGroup(env, notionRequiredKeys, "Incomplete Notion configuration");
  const llmProvider = readModelProvider(env.LLM_PROVIDER, "deepseek");
  const profileDirectory = dirname(env.PROFILE_CONFIG_PATH!.trim());
  const normalizedProfiles = profiles.map((profile) =>
    normalizeProfile(profile, env, profileDirectory)
  );
  if (
    normalizedProfiles.some((profile) =>
      ["booking-venue", "booking-vehicle"].includes(profile.name)
    )
  )
    throw new Error("Booking channels require dedicated relay configuration");
  assertSharedAccountLinkProvider(normalizedProfiles);
  validateProviderPolicy(normalizedProfiles, llmProvider);
  validateAccessConfig(normalizedProfiles, env);
  const attachmentScanQueueUrl = readAttachmentScanQueueUrl(env);
  const requiresDurableAttachmentScanning =
    env.NODE_ENV === "production" &&
    normalizedProfiles.some((profile) => profile.enabledFunctions.includes("save_resource"));
  if (requiresDurableAttachmentScanning && !attachmentScanQueueUrl) {
    throw new Error(
      "ATTACHMENT_SCAN_QUEUE_URL is required in production when save_resource is enabled"
    );
  }
  if (requiresDurableAttachmentScanning && !env.REDIS_URL?.trim()) {
    throw new Error("REDIS_URL is required in production when save_resource is enabled");
  }
  const observabilityHmacKey = env.OBSERVABILITY_HMAC_KEY?.trim();
  if (observabilityHmacKey && observabilityHmacKey.length < 32) {
    throw new Error("OBSERVABILITY_HMAC_KEY must contain at least 32 characters");
  }
  if (env.NODE_ENV === "production" && !observabilityHmacKey) {
    throw new Error("OBSERVABILITY_HMAC_KEY is required in production");
  }
  const catalogSyncDependencies = loadCatalogSyncDependencies(env);
  const auditDispatchEnabled = readBool(env.AUDIT_DISPATCH_ENABLED, false);
  const auditAppId = env.AUDIT_APP_ID?.trim() || "audit-log";
  const auditToken = env.AUDIT_TOKEN?.trim();
  const auditPrivateBaseUrl = env.AUDIT_PRIVATE_BASE_URL;
  const gatewayPrivateToken = env.LINE_GATEWAY_PRIVATE_TOKEN;
  if (gatewayPrivateToken !== undefined && !/^[a-f0-9]{64}$/u.test(gatewayPrivateToken)) {
    throw new Error("Invalid LINE Gateway HTTPS credential");
  }
  const operationsBaseUrl = env.OPERATIONS_PRIVATE_BASE_URL;
  const operationsToken = env.OPERATIONS_LINE_PRIVATE_TOKEN;
  const accountToken = env.ACCOUNT_LINE_PRIVATE_TOKEN;
  const cmsBaseUrl = env.CMS_PRIVATE_BASE_URL;
  const cmsToken = env.CMS_LINE_PRIVATE_TOKEN;
  const assetBaseUrl = readAssetApiBaseUrl(env);
  if (Boolean(operationsBaseUrl) !== Boolean(operationsToken)) {
    throw new Error("Operations HTTPS requires both the origin and caller credential");
  }
  if (Boolean(cmsBaseUrl) !== Boolean(cmsToken)) {
    throw new Error("CMS HTTPS requires both the origin and caller credential");
  }

  if (auditAppId !== "audit-log" && auditAppId !== "audit-log-test") {
    throw new Error("AUDIT_APP_ID is invalid");
  }
  if (auditDispatchEnabled && !auditToken) {
    throw new Error("AUDIT_TOKEN is required when audit dispatch is enabled");
  }
  return {
    bookingRelays: loadBookingRelays(
      env,
      normalizedProfiles.map((profile) => profile.channelSecret)
    ),
    serviceName: env.SERVICE_NAME || "hhc-line-function-bot",
    lineHarnessHandoff: readBool(env.LINE_HARNESS_HANDOFF, false),
    host: env.HOST || "0.0.0.0",
    port: readInt(env.PORT, 3000),
    timeZone: readTimeZone(env.TIME_ZONE),
    healthPath: env.HEALTH_PATH || "/healthz",
    readyPath: env.READY_PATH || "/readyz",
    maxBodyBytes: readInt(env.MAX_BODY_BYTES, 262_144),
    attachments: {
      maxBytes: readInt(env.MAX_ATTACHMENT_BYTES, 25 * 1024 * 1024),
      lineDownloadTimeoutMs: readInt(env.LINE_CONTENT_DOWNLOAD_TIMEOUT_MS, 30_000),
      ...(attachmentScanQueueUrl ? { scanQueueUrl: attachmentScanQueueUrl } : {})
    },
    profiles: normalizedProfiles.map((profile) => ({
      ...profile,
      enabledFunctions: profile.enabledFunctions as CapabilityName[]
    })),
    llm: {
      provider: llmProvider,
      openaiApiKey: env.OPENAI_API_KEY || undefined,
      openaiProxyUrl: readOpenAiProxyUrl(env.OPENAI_PROXY_URL),
      deepseekApiKey: env.DEEPSEEK_API_KEY || undefined,
      deepseekBaseUrl: env.DEEPSEEK_BASE_URL || "https://api.deepseek.com",
      deepseekModel: env.DEEPSEEK_MODEL || "deepseek-v4-flash",
      deepseekTimeoutMs: readInt(env.DEEPSEEK_TIMEOUT_MS, 8000),
      contextWindowTokens: readInt(env.LLM_CONTEXT_WINDOW_TOKENS, 128_000),
      runtimeContextBudgetTokens: readInt(env.LLM_RUNTIME_CONTEXT_BUDGET_TOKENS, 24_000),
      contextCompressionThresholdRatio: readFloat(
        env.LLM_CONTEXT_COMPRESSION_THRESHOLD_RATIO,
        0.75
      ),
      generalMaxOutputTokens: readInt(env.LLM_GENERAL_MAX_OUTPUT_TOKENS, 512),
      routeMaxOutputTokens: readInt(env.LLM_ROUTE_MAX_OUTPUT_TOKENS, 256)
    },
    ...catalogSyncDependencies,
    wikipedia: {
      userAgent: env.WIKIMEDIA_USER_AGENT || "HHCLineBot/1.0 (https://alive.org.tw/contact)",
      timeoutMs: readInt(env.WIKIPEDIA_TIMEOUT_MS, 8000)
    },
    redisRecoveryCutoffMs: recoveryCutoff(env),
    redis: env.REDIS_URL?.trim()
      ? {
          url: env.REDIS_URL,
          keyPrefix: env.REDIS_KEY_PREFIX || "hhc-line-function-bot"
        }
      : undefined,
    database: env.DATABASE_URL?.trim()
      ? {
          url: env.DATABASE_URL,
          ssl: readBool(env.DATABASE_SSL, false)
        }
      : undefined,
    access: {
      registrationInviteCodeTtlMinutes: readInt(env.REGISTRATION_INVITE_CODE_TTL_MINUTES, 60),
      confirmationTtlMinutes: readInt(env.CONFIRMATION_TTL_MINUTES, 5)
    },
    rateLimit: {
      enabled: readBool(env.RATE_LIMIT_ENABLED, true),
      windowMs: readInt(env.RATE_LIMIT_WINDOW_MS, 60_000),
      maxRequests: readInt(env.RATE_LIMIT_MAX_REQUESTS, 20),
      groupMaxRequests: readInt(env.RATE_LIMIT_GROUP_MAX_REQUESTS, 100)
    },
    lastErrors: {
      maxEntries: readInt(env.LAST_ERRORS_MAX_ENTRIES, 20)
    },
    observability: {
      ...(observabilityHmacKey ? { hmacKey: observabilityHmacKey } : {})
    },
    account: {
      baseUrl: readAccountApiBaseUrl(env),
      timeoutMs: readInt(env.ACCOUNT_API_TIMEOUT_MS, 3000),
      ...(accountToken ? { privateToken: accountToken } : {})
    },
    asset: {
      workloadAuth: readAssetWorkloadAuth(env),
      baseUrl: assetBaseUrl,
      timeoutMs: readInt(env.ASSET_API_TIMEOUT_MS, 3000)
    },
    ...(operationsBaseUrl && operationsToken
      ? { operations: { baseUrl: operationsBaseUrl, token: operationsToken } }
      : {}),
    ...(cmsBaseUrl && cmsToken ? { cms: { baseUrl: cmsBaseUrl, token: cmsToken } } : {}),
    mediaSync: {
      lifecycleEnabled: readBool(env.MEDIA_SYNC_LIFECYCLE_ENABLED, false),
      gatewayCallerAppId: readDaprAppId(
        env.MEDIA_SYNC_GATEWAY_CALLER_APP_ID,
        "api-gateway",
        "MEDIA_SYNC_GATEWAY_CALLER_APP_ID"
      ),
      appApiToken: env.APP_API_TOKEN ?? "",
      ...(gatewayPrivateToken ? { gatewayPrivateToken } : {})
    },
    audit: {
      dispatchEnabled: auditDispatchEnabled,
      appId: auditAppId,
      ...(auditToken ? { token: auditToken } : {}),
      ...(auditPrivateBaseUrl ? { privateBaseUrl: auditPrivateBaseUrl } : {}),
      daprHttpPort: readInt(env.DAPR_HTTP_PORT, 3500)
    }
  };
}

function readAccountApiBaseUrl(env: NodeJS.ProcessEnv): string {
  const explicit = env.ACCOUNT_API_BASE_URL?.trim();
  if (explicit) {
    const url = new URL(explicit);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("ACCOUNT_API_BASE_URL must use HTTP or HTTPS");
    }
    return explicit.replace(/\/+$/u, "");
  }
  const appId = env.ACCOUNT_API_APP_ID?.trim() || "account-api";
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(appId)) {
    throw new Error("ACCOUNT_API_APP_ID is invalid");
  }
  return `http://127.0.0.1:${readInt(env.DAPR_HTTP_PORT, 3500)}/v1.0/invoke/${appId}/method`;
}

function readAssetApiBaseUrl(env: NodeJS.ProcessEnv): string {
  const explicit = env.ASSET_API_BASE_URL?.trim();
  if (explicit) {
    validateInternalServiceOrigin(explicit, "asset-api", env.NODE_ENV);
    const url = new URL(explicit);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("ASSET_API_BASE_URL must use HTTP or HTTPS");
    }
    return explicit.replace(/\/+$/u, "");
  }
  const appId = readDaprAppId(env.ASSET_API_APP_ID, "asset-api", "ASSET_API_APP_ID");
  return `http://127.0.0.1:${readInt(env.DAPR_HTTP_PORT, 3500)}/v1.0/invoke/${appId}/method`;
}

function readDaprAppId(value: string | undefined, fallback: string, field: string): string {
  const appId = value?.trim() || fallback;
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(appId)) {
    throw new Error(`${field} is invalid`);
  }
  return appId;
}

function readAttachmentScanQueueUrl(env: NodeJS.ProcessEnv): string | undefined {
  const value = env.ATTACHMENT_SCAN_QUEUE_URL?.trim();
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") {
      throw new Error("invalid protocol");
    }
  } catch {
    throw new Error("ATTACHMENT_SCAN_QUEUE_URL must be a valid HTTPS URL");
  }
  return value;
}

type ParsedProfile = z.infer<typeof profileSchema>;
type NormalizedProfile = Omit<
  ParsedProfile,
  | "channelSecret"
  | "channelSecretEnv"
  | "channelAccessToken"
  | "channelAccessTokenEnv"
  | "accountLink"
  | "permissionRequiredFunctions"
  | "smallTalk"
  | "agent"
> & {
  channelSecret: string;
  channelAccessToken: string;
  smallTalk: SmallTalkConfig;
  agent?: {
    provider?: ModelProviderName;
    model?: string;
    summaryModel?: string;
    reasoningEffort?: "none";
    fallback?: { provider: "deepseek"; model: string; summaryModel: string };
    personaPrompt: string;
    memoryPolicyPrompt: string;
  };
  allowedProviders: ModelProviderName[];
  allowSubscriptionProviders: boolean;
  providerPolicy: ProviderPolicy;
  permissionRequiredFunctions: CapabilityName[];
  accountLink?: {
    displayName: string;
    lineId: string;
    providerId: string;
  };
};

function normalizeProfile(
  profile: ParsedProfile,
  env: NodeJS.ProcessEnv,
  profileDirectory: string
): NormalizedProfile {
  const { accountLink, agent, channelSecretEnv, channelAccessTokenEnv, ...profileConfig } = profile;
  const allowedProviders = uniqueProviders(profile.allowedProviders ?? ["deepseek"]);
  const channelSecret = resolveRequiredProfileValue(
    profile.name,
    "channelSecret",
    profile.channelSecret,
    channelSecretEnv,
    env
  );
  const channelAccessToken = resolveRequiredProfileValue(
    profile.name,
    "channelAccessToken",
    profile.channelAccessToken,
    channelAccessTokenEnv,
    env
  );
  return {
    ...profileConfig,
    channelSecret,
    channelAccessToken,
    permissionRequiredFunctions: profile.permissionRequiredFunctions ?? [],
    ...(agent ? { agent: readAgentPrompts(profile.name, agent, profileDirectory) } : {}),
    ...(accountLink ? { accountLink: normalizeAccountLinkPresentation(profile, env) } : {}),
    smallTalk: normalizeSmallTalkConfig(profile.smallTalk),
    allowedProviders,
    providerPolicy: normalizeProviderPolicy({
      profileName: profile.name,
      allowedProviders,
      explicitPolicy: profile.providerPolicy
    }),
    directAccessPolicy:
      profile.directAccessPolicy ?? (profile.allowDirectUser ? "managed" : "blocked"),
    groupAccessPolicy: profile.groupAccessPolicy ?? "blocked"
  };
}

function readAgentPrompts(
  profileName: string,
  files: NonNullable<ParsedProfile["agent"]>,
  profileDirectory: string
): NonNullable<NormalizedProfile["agent"]> {
  const expectedDirectory = `agents/${profileName}/`;
  if (
    !files.personaFile.startsWith(expectedDirectory) ||
    !files.memoryPolicyFile.startsWith(expectedDirectory)
  ) {
    throw new Error(`Profile ${profileName} agent prompt files must stay in its profile directory`);
  }
  return {
    provider: files.provider,
    model: files.model,
    summaryModel: files.summaryModel,
    reasoningEffort: files.reasoningEffort,
    fallback: files.fallback,
    personaPrompt: readAgentPrompt(profileDirectory, files.personaFile),
    memoryPolicyPrompt: readAgentPrompt(profileDirectory, files.memoryPolicyFile)
  };
}

function readAgentPrompt(profileDirectory: string, relativePath: string): string {
  const content = readFileSync(join(profileDirectory, relativePath), "utf8").trim();
  if (!content || content.length > 12_000) {
    throw new Error(`Agent prompt file ${relativePath} must contain 1 to 12000 characters`);
  }
  return content;
}

function normalizeAccountLinkPresentation(
  profile: ParsedProfile,
  env: NodeJS.ProcessEnv
): NonNullable<NormalizedProfile["accountLink"]> {
  const accountLink = profile.accountLink!;
  const lineId = resolveRequiredProfileValue(
    profile.name,
    "accountLink.lineId",
    undefined,
    accountLink.lineIdEnv,
    env
  );
  if (!/^@[A-Za-z0-9._-]{1,32}$/u.test(lineId)) {
    throw new Error(
      `Profile ${profile.name} environment reference ${accountLink.lineIdEnv} must be a canonical @ LINE ID`
    );
  }
  return {
    displayName: accountLink.displayName,
    lineId,
    providerId: resolveRequiredProfileValue(
      profile.name,
      "accountLink.providerId",
      undefined,
      accountLink.providerIdEnv,
      env
    )
  };
}

function assertSharedAccountLinkProvider(profiles: NormalizedProfile[]): void {
  const providerIds = new Set(
    profiles.flatMap((profile) => (profile.accountLink ? [profile.accountLink.providerId] : []))
  );
  if (providerIds.size > 1) {
    throw new Error("Account-link-enabled profiles must use the same LINE provider");
  }
}

function resolveRequiredProfileValue(
  profileName: string,
  fieldName: string,
  directValue: string | undefined,
  envName: string | undefined,
  env: NodeJS.ProcessEnv
): string {
  const value = resolveOptionalProfileValue(profileName, fieldName, directValue, envName, env);
  if (!value) {
    throw new Error(`Profile ${profileName} must configure ${fieldName} or ${fieldName}Env`);
  }
  return value;
}

function resolveOptionalProfileValue(
  profileName: string,
  fieldName: string,
  directValue: string | undefined,
  envName: string | undefined,
  env: NodeJS.ProcessEnv
): string | undefined {
  if (envName) {
    const value = env[envName]?.trim();
    if (!value) {
      throw new Error(`Profile ${profileName} environment reference ${envName} is missing`);
    }
    return value;
  }
  return directValue?.trim() || undefined;
}

function normalizeSmallTalkConfig(config: ParsedProfile["smallTalk"]): SmallTalkConfig {
  const prompting = normalizeSmallTalkPrompting(config);
  return {
    mode: config.mode,
    maxChars: config.maxChars,
    ...(prompting ? { prompting } : {})
  };
}

function normalizeSmallTalkPrompting(
  config: ParsedProfile["smallTalk"]
): SmallTalkPromptingConfig | undefined {
  const prompting: SmallTalkPromptingConfig = {
    ...(config.prompting ?? {})
  };
  if (config.personaPrompt && !prompting.personaPrompt) {
    prompting.personaPrompt = config.personaPrompt;
  }
  return Object.keys(prompting).length > 0 ? prompting : undefined;
}

function uniqueProviders(providers: ModelProviderName[]): ModelProviderName[] {
  const seen = new Set<string>();
  return providers.filter((provider) => {
    if (seen.has(provider)) {
      return false;
    }
    seen.add(provider);
    return true;
  });
}

function validateProviderPolicy(
  profiles: NormalizedProfile[],
  defaultProvider: ModelProviderName
): void {
  for (const profile of profiles) {
    if (profile.agent && !profile.allowedProviders.includes(profile.agent.provider ?? "deepseek"))
      throw new Error("helper_provider_not_allowed");
    if (profile.agent?.provider === "openai" && !profile.agent.model)
      throw new Error("helper_openai_model_required");
    if (
      profile.agent?.provider === "openai" &&
      [profile.agent.model, profile.agent.summaryModel].includes("gpt-6-luna") &&
      profile.agent.reasoningEffort !== "none"
    )
      throw new Error("helper_luna_chat_requires_reasoning_none");
    for (const provider of profile.allowedProviders) {
      if (providerCapabilities[provider].subscriptionBased && !profile.allowSubscriptionProviders) {
        throw new Error(`Profile ${profile.name} cannot allow subscription provider ${provider}`);
      }
    }
    if (
      profile.agent?.fallback &&
      (profile.name !== "helper" ||
        profile.agent.provider !== "openai" ||
        !profile.allowedProviders.includes("deepseek"))
    ) {
      throw new Error("Helper fallback requires primary OpenAI and explicitly allowed DeepSeek");
    }
    if (
      profile.allowedProviders.length > 0 &&
      !profile.allowedProviders.includes(defaultProvider)
    ) {
      throw new Error(
        `Profile ${profile.name} default provider ${defaultProvider} must be listed in allowedProviders`
      );
    }
  }
}

function assertNoRetiredLocalModelRuntimeSettings(env: NodeJS.ProcessEnv): void {
  const retiredProvider = ["olla", "ma"].join("");
  const retiredEnvToken = retiredProvider.toUpperCase();
  if (
    env.LLM_PROVIDER === retiredProvider ||
    env.LLM_FALLBACK_PROVIDER?.trim() ||
    Object.entries(env).some(
      ([name, value]) =>
        Boolean(value?.trim()) &&
        (name.startsWith(`${retiredEnvToken}_`) ||
          name.includes(`_${retiredEnvToken}_`) ||
          name === "EMBEDDING_KEEP_ALIVE")
    )
  ) {
    throw new Error("Local model runtime settings are no longer supported");
  }
}

function loadCatalogSyncDependencies(
  env: NodeJS.ProcessEnv
): Pick<CatalogSyncConfig, "graph" | "notion" | "knowledge"> {
  const knowledgeEmbedding = readKnowledgeEmbeddingConfig(env);
  return {
    knowledge: env.NOTION_TOKEN
      ? {
          notionToken: env.NOTION_TOKEN,
          embedding: knowledgeEmbedding!
        }
      : undefined,
    graph:
      env.GRAPH_TENANT_ID &&
      env.GRAPH_CLIENT_ID &&
      env.GRAPH_CLIENT_SECRET &&
      env.GRAPH_DRIVE_ID &&
      env.GRAPH_PPT_FOLDER_ITEM_ID
        ? {
            tenantId: env.GRAPH_TENANT_ID,
            clientId: env.GRAPH_CLIENT_ID,
            clientSecret: env.GRAPH_CLIENT_SECRET,
            driveId: env.GRAPH_DRIVE_ID,
            pptFolderItemId: env.GRAPH_PPT_FOLDER_ITEM_ID,
            sheetMusicAllowedExtensions: readList(
              env.SHEET_MUSIC_ALLOWED_EXTENSIONS || "pdf,jpg,jpeg,png"
            ).map((ext) => (ext.startsWith(".") ? ext : `.${ext}`)),
            allowedExtensions: [".pptx", ".ppt", ".key", ".odp"],
            defaultIncludePdf: false,
            linkType: readGraphLinkType(env.GRAPH_LINK_TYPE),
            linkScope: readGraphLinkScope(env.GRAPH_LINK_SCOPE)
          }
        : undefined,
    notion:
      env.NOTION_TOKEN &&
      env.NOTION_SERVICE_DATABASE_ID &&
      env.NOTION_DATE_PROPERTY &&
      env.NOTION_MEETING_PROPERTY &&
      env.NOTION_ROLE_PROPERTY &&
      env.NOTION_PERSON_PROPERTY
        ? {
            token: env.NOTION_TOKEN,
            databaseId: env.NOTION_SERVICE_DATABASE_ID,
            properties: {
              date: env.NOTION_DATE_PROPERTY,
              meeting: env.NOTION_MEETING_PROPERTY,
              role: env.NOTION_ROLE_PROPERTY,
              person: env.NOTION_PERSON_PROPERTY
            }
          }
        : undefined
  };
}

function readKnowledgeEmbeddingConfig(
  env: NodeJS.ProcessEnv
): KnowledgeConfig["embedding"] | undefined {
  if (["OPENAI_BASE_URL", "OPENAI_EMBEDDING_MODEL"].some((name) => env[name] !== undefined)) {
    throw new Error("Direct OpenAI embedding settings are no longer supported");
  }
  if (env.EMBEDDING_DIMENSIONS !== undefined) {
    throw new Error("EMBEDDING_DIMENSIONS is not supported");
  }
  if (!env.NOTION_TOKEN) return undefined;
  if (env.EMBEDDING_PROVIDER?.trim() !== "azure_openai") {
    throw new Error("EMBEDDING_PROVIDER must be azure_openai");
  }
  const apiKey = env.AZURE_OPENAI_EMBEDDING_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "AZURE_OPENAI_EMBEDDING_API_KEY is required when knowledge embeddings are enabled"
    );
  }
  const endpoint = readAzureEmbeddingEndpoint(env.AZURE_OPENAI_EMBEDDING_ENDPOINT);
  if (env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT?.trim() !== AZURE_OPENAI_EMBEDDING_DEPLOYMENT) {
    throw new Error("AZURE_OPENAI_EMBEDDING_DEPLOYMENT must be text-embedding-3-small");
  }
  if (env.AZURE_OPENAI_EMBEDDING_API_VERSION?.trim() !== AZURE_OPENAI_EMBEDDING_API_VERSION) {
    throw new Error("AZURE_OPENAI_EMBEDDING_API_VERSION must be 2024-10-21");
  }
  if (env.EMBEDDING_MODEL?.trim() !== AZURE_OPENAI_EMBEDDING_MODEL) {
    throw new Error("EMBEDDING_MODEL must be text-embedding-3-small");
  }
  return {
    provider: "azure_openai",
    apiKey,
    endpoint,
    deployment: AZURE_OPENAI_EMBEDDING_DEPLOYMENT,
    apiVersion: AZURE_OPENAI_EMBEDDING_API_VERSION,
    model: AZURE_OPENAI_EMBEDDING_MODEL,
    dimensions: AZURE_OPENAI_EMBEDDING_DIMENSIONS,
    batchSize: readInt(env.EMBEDDING_BATCH_SIZE, 16),
    timeoutMs: readInt(env.EMBEDDING_TIMEOUT_MS, 30_000)
  };
}

function readAzureEmbeddingEndpoint(value: string | undefined): string {
  let endpoint: URL;
  try {
    endpoint = new URL(value ?? "");
  } catch {
    throw new Error("AZURE_OPENAI_EMBEDDING_ENDPOINT must be an Azure HTTPS endpoint");
  }
  const hostname = endpoint.hostname.toLowerCase();
  if (
    endpoint.protocol !== "https:" ||
    (!hostname.endsWith(".cognitiveservices.azure.com") && !hostname.endsWith(".openai.azure.com"))
  ) {
    throw new Error("AZURE_OPENAI_EMBEDDING_ENDPOINT must be an Azure HTTPS endpoint");
  }
  endpoint.pathname = "/";
  endpoint.search = "";
  endpoint.hash = "";
  return endpoint.toString();
}

function assertNoLegacyProfileFields(parsedProfiles: unknown): void {
  if (!Array.isArray(parsedProfiles)) {
    return;
  }
  for (const profile of parsedProfiles) {
    if (
      profile &&
      typeof profile === "object" &&
      (Object.prototype.hasOwnProperty.call(profile, "adminUserId") ||
        Object.prototype.hasOwnProperty.call(profile, "adminUserIdEnv") ||
        Object.prototype.hasOwnProperty.call(profile, "adminUserIds"))
    ) {
      throw new Error("LINE admin profile settings are no longer supported; use Account roles");
    }
    if (
      profile &&
      typeof profile === "object" &&
      Object.prototype.hasOwnProperty.call(profile, "allowedUserIds")
    ) {
      throw new Error("allowedUserIds is no longer supported; use registration and access DB");
    }
    if (
      profile &&
      typeof profile === "object" &&
      Object.prototype.hasOwnProperty.call(profile, "allowedGroupIds")
    ) {
      throw new Error("allowedGroupIds is no longer supported; use access DB");
    }
    if (
      profile &&
      typeof profile === "object" &&
      "registration" in profile &&
      profile.registration &&
      typeof profile.registration === "object" &&
      Object.prototype.hasOwnProperty.call(profile.registration, "inviteCodeRequired")
    ) {
      throw new Error(
        "registration.inviteCodeRequired is no longer supported; use /registry invite codes"
      );
    }
  }
}

function assertProfileFunctionPolicy(profiles: ParsedProfile[]): void {
  for (const profile of profiles) {
    const permissionRequiredFunctions = profile.permissionRequiredFunctions ?? [];
    if (new Set(permissionRequiredFunctions).size !== permissionRequiredFunctions.length) {
      throw new Error(
        `Profile ${profile.name} permissionRequiredFunctions must contain unique functions`
      );
    }
    if (
      permissionRequiredFunctions.some(
        (functionName) => !profile.enabledFunctions.includes(functionName)
      )
    ) {
      throw new Error(
        `Profile ${profile.name} permissionRequiredFunctions must be a subset of enabledFunctions`
      );
    }
  }
}

function assertProductionSafeProfiles(profiles: ParsedProfile[]): void {
  for (const profile of profiles) {
    if (!profile.permissionRequiredFunctions) {
      throw new Error(
        `Production profile ${profile.name} must declare permissionRequiredFunctions`
      );
    }
    if (profile.channelSecret) {
      throw new Error(
        `Production profile ${profile.name} must use channelSecretEnv instead of channelSecret`
      );
    }
    if (profile.channelAccessToken) {
      throw new Error(
        `Production profile ${profile.name} must use channelAccessTokenEnv instead of channelAccessToken`
      );
    }
    if (profile.smallTalk.mode === "llm") {
      if (profile.agent) continue;
      const prompting = profile.smallTalk.prompting;
      for (const key of [
        "personaPrompt",
        "conversationRulesPrompt",
        "safetyRulesPrompt",
        "formatRulesPrompt"
      ] as const) {
        if (!prompting?.[key]?.trim()) {
          throw new Error(
            `Production LLM smallTalk prompting for ${profile.name} must include ${key}`
          );
        }
      }
    }
  }
}

function validateAccessConfig(
  profiles: Array<Pick<ParsedProfile, "registration">>,
  env: NodeJS.ProcessEnv
): void {
  const registrationProfiles = profiles.filter((profile) => profile.registration.enabled);
  if (registrationProfiles.length === 0) {
    return;
  }
  if (!env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is required when profile registration is enabled");
  }
  if (!env.REDIS_URL?.trim()) {
    throw new Error("REDIS_URL is required when profile registration is enabled");
  }
}

const graphRequiredKeys = [
  "GRAPH_TENANT_ID",
  "GRAPH_CLIENT_ID",
  "GRAPH_CLIENT_SECRET",
  "GRAPH_DRIVE_ID",
  "GRAPH_PPT_FOLDER_ITEM_ID"
];

const notionRequiredKeys = [
  "NOTION_TOKEN",
  "NOTION_SERVICE_DATABASE_ID",
  "NOTION_DATE_PROPERTY",
  "NOTION_MEETING_PROPERTY",
  "NOTION_ROLE_PROPERTY",
  "NOTION_PERSON_PROPERTY"
];

function assertUniqueValues(values: string[], message: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      throw new Error(`${message}: ${value}`);
    }
    seen.add(value);
  }
}

function assertCompleteGroup(
  env: NodeJS.ProcessEnv,
  requiredKeys: string[],
  message: string
): void {
  const present = requiredKeys.filter((key) => Boolean(env[key]?.trim()));
  if (present.length > 0 && present.length !== requiredKeys.length) {
    const missing = requiredKeys.filter((key) => !env[key]?.trim());
    throw new Error(`${message}; missing ${missing.join(", ")}`);
  }
}

function readProfilesJson(env: NodeJS.ProcessEnv): string {
  const hasLegacyProfileConfig = Boolean(
    env.BOT_PROFILES_JSON?.trim() || env.BOT_PROFILES_BASE64_JSON?.trim()
  );
  if (hasLegacyProfileConfig) {
    throw new Error("Profile config must use PROFILE_CONFIG_PATH");
  }
  const configPath = env.PROFILE_CONFIG_PATH?.trim();
  if (!configPath) {
    throw new Error("PROFILE_CONFIG_PATH is required");
  }
  return readFileSync(configPath, "utf8");
}

function readInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") {
    return fallback;
  }
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function readFloat(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readModelProvider(
  value: string | undefined,
  fallback: ModelProviderName
): ModelProviderName {
  if (value === "openai_codex_oauth" || value === "codex_app_server" || value === "codex") {
    throw new Error(`${value} is no longer supported`);
  }
  if (value === "deepseek") {
    return "deepseek";
  }
  return fallback;
}

function readList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function readGraphLinkType(value: string | undefined): "view" | "edit" | "embed" {
  if (value === "edit" || value === "embed") {
    return value;
  }
  return "view";
}

function readGraphLinkScope(value: string | undefined): "anonymous" | "organization" {
  return value === "organization" ? "organization" : "anonymous";
}

export function readOpenAiProxyUrl(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new Error(
      "OPENAI_PROXY_URL must be an HTTP(S) origin without credentials, path, query or fragment"
    );
  }
}
