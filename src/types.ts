import type { Readable } from "node:stream";

import { CAPABILITY_NAMES, type CapabilityName } from "./capabilities/names.js";
import type { LineReplyOptions } from "./application/contracts/function-execution.js";

export type {
  AdminActionRouteInput,
  AdminActionRouteResult,
  AdminActionRouterPort,
  FunctionRouterPort,
  RouteInput,
  RouteObserver,
  RouteObserverEvent,
  RouteResult
} from "./application/contracts/routing.js";
export type {
  AdminCommandContext,
  AdminHandler,
  AdminHandlerRegistry,
  AgentResourceReference,
  AgentResourceStorage,
  AgentResourceType,
  FunctionExecutionResult,
  FunctionHandler,
  FunctionHandlerContext,
  FunctionRegistry,
  LineReplyOptions,
  PostbackContext,
  PostbackHandler,
  PostbackHandlerRegistry,
  PostbackRequest,
  QuickReplyItem,
  TextMessageContext,
  TextMessageHandler,
  TextMessageHandlerRegistry,
  TextMessageRequest
} from "./application/contracts/function-execution.js";

export const SYSTEM_ACTION_NAMES = [
  "introduce_bot",
  "small_talk",
  "show_help",
  "account_login",
  "show_account"
] as const;

export type SystemActionName = (typeof SYSTEM_ACTION_NAMES)[number];

export const SMALL_TALK_CATEGORIES = [
  "greeting",
  "wellbeing",
  "thanks",
  "encouragement",
  "reassurance",
  "persona",
  "light_joke"
] as const;

export type SmallTalkCategory = (typeof SMALL_TALK_CATEGORIES)[number];

export const ADMIN_ACTION_NAMES = [
  "invite_code_create",
  "function_scope_grant",
  "function_scope_revoke",
  "function_scope_list",
  "knowledge_source_add",
  "knowledge_source_list",
  "knowledge_source_sync",
  "knowledge_source_enable",
  "knowledge_source_disable",
  "knowledge_source_remove"
] as const;

export type AdminActionName = (typeof ADMIN_ACTION_NAMES)[number];

export type ActionName = CapabilityName | SystemActionName | AdminActionName;

export type JsonRecord = Record<string, unknown>;

export const MODEL_PROVIDER_NAMES = ["deepseek", "openai"] as const;

export type ModelProviderName = (typeof MODEL_PROVIDER_NAMES)[number];
export type RouteProviderName = ModelProviderName | "keyword" | "router";

export const AGENT_PLAN_DISPOSITIONS = [
  "execute",
  "continue",
  "refine",
  "advance",
  "select",
  "switch",
  "clarify",
  "chat",
  "deny"
] as const;

export type AgentPlanDisposition = (typeof AGENT_PLAN_DISPOSITIONS)[number];
export type AgentPlanPrimitive = string | number | boolean;
export type AgentPlanValue = AgentPlanPrimitive | AgentPlanPrimitive[];
export type AgentPlanRecord = Record<string, AgentPlanValue>;

export interface AgentPlanProposal {
  version: 1;
  disposition: AgentPlanDisposition;
  capability?: CapabilityName;
  arguments: AgentPlanRecord;
  references?: AgentPlanRecord;
  confidence: number;
}

export type AgentPlannerAttemptStatus = "accepted" | "invalid_output" | "timeout" | "unavailable";

export type AgentPlannerAttemptReason =
  | "valid_proposal"
  | "invalid_json"
  | "invalid_schema"
  | "candidate_not_allowed"
  | "timeout"
  | "provider_unavailable";

export interface AgentPlannerAttemptDiagnostic {
  provider: ModelProviderName;
  status: AgentPlannerAttemptStatus;
  reason: AgentPlannerAttemptReason;
  durationMs: number;
  candidateCount: number;
}

export interface ProposedAgentPlan extends AgentPlanProposal {
  status: "proposed";
  provider: ModelProviderName;
  attempts: AgentPlannerAttemptDiagnostic[];
}

export interface NoAgentPlan {
  status: "no_plan";
  reasonCode: "no_candidates" | "providers_disabled" | "providers_unavailable" | "invalid_output";
  attempts: AgentPlannerAttemptDiagnostic[];
}

export type AgentPlannerResult = ProposedAgentPlan | NoAgentPlan;

export const MODEL_PROVIDER_LANE_NAMES = [
  "function_routing",
  "admin_routing",
  "memory_routing",
  "smart_talk",
  "general_agent",
  "context_compression",
  "web_summarization"
] as const;

export type ModelProviderLane = (typeof MODEL_PROVIDER_LANE_NAMES)[number];

export interface ProviderLanePolicy {
  primary: ModelProviderName;
  fallback?: ModelProviderName;
}

export type ProviderPolicy = Partial<Record<ModelProviderLane, ProviderLanePolicy>>;

export interface ProviderCapabilities {
  structuredOutput: boolean;
  smartTalk: boolean;
  largeContext: boolean;
  requiresExternalAuth: boolean;
  subscriptionBased: boolean;
  remoteApi: boolean;
}

export type DirectAccessPolicy = "managed" | "public" | "blocked";

export type GroupAccessPolicy = "managed" | "blocked";

export interface RegistrationConfig {
  enabled: boolean;
}

export interface SmallTalkConfig {
  mode: "template" | "llm";
  maxChars: number;
  prompting?: SmallTalkPromptingConfig;
}

export interface SmallTalkPromptingConfig {
  personaPrompt?: string;
  conversationRulesPrompt?: string;
  safetyRulesPrompt?: string;
  formatRulesPrompt?: string;
}

export interface GeneralAgentConfig {
  enabled: boolean;
  conversationWindowSeconds: number;
}

export interface MeetingReference {
  key: string;
  aliases: string[];
}

export interface SchedulePolicyConfig {
  meetingReferences: MeetingReference[];
  domains: ScheduleDomainConfig[];
}

export type ScheduleDomainInputSchema = "assignment_rows_v1" | "family_rotation_v1";

export type ScheduleDomainBinding =
  | {
      kind: "canonical";
      sourceKeys: string[];
      allowLiveFallback: boolean;
    }
  | {
      kind: "saved_schedule";
      scheduleType: string;
    };

export interface ScheduleDomainConfig {
  key: string;
  displayName: string;
  aliases: string[];
  routingHints: string[];
  schemaVersion: number;
  inputSchema: ScheduleDomainInputSchema;
  occurrencePolicy: string;
  binding: ScheduleDomainBinding;
  origins: Array<"notion" | "line">;
  writePolicy: {
    mode: "read_only" | "replace_add";
    allowedOperations: Array<"replace" | "add_entry">;
  };
  priority: number;
  revision: string;
  freshnessPolicy: {
    maxAgeSeconds: number;
    staleBehavior: "reject" | "allow_with_notice";
  };
}

export interface LongRunningJobsConfig {
  enabled: boolean;
  inlineReplyTimeoutMs: number;
  resultTtlMinutes: number;
}

export interface RawAccountLinkPresentation {
  displayName: string;
  lineIdEnv: string;
  providerIdEnv: string;
}

export interface AccountLinkPresentation {
  displayName: string;
  lineId: string;
  providerId: string;
}

export interface ProfileFunctionPolicy {
  enabledFunctions: CapabilityName[];
  permissionRequiredFunctions: CapabilityName[];
}

export interface BotProfileConfig extends ProfileFunctionPolicy {
  name: string;
  identityLine?: string;
  webhookPath: string;
  channelSecret: string;
  channelAccessToken: string;
  allowDirectUser: boolean;
  allowRooms: boolean;
  allowedMessageTypes: string[];
  groupRequireWakeWord: boolean;
  wakeKeywords: string[];
  acceptMention: boolean;
  accountLink?: AccountLinkPresentation;
  /** @deprecated Test fixtures only. Production profile parsing rejects this field. */
  adminUserId?: string;
  adminDirectOnly?: boolean;
  directAccessPolicy?: DirectAccessPolicy;
  groupAccessPolicy?: GroupAccessPolicy;
  registration?: RegistrationConfig;
  agent?: {
    provider?: ModelProviderName;
    model?: string;
    summaryModel?: string;
    reasoningEffort?: "none";
    fallback?: { provider: "deepseek"; model: string; summaryModel: string };
    personaPrompt: string;
    memoryPolicyPrompt: string;
  };
  smallTalk?: SmallTalkConfig;
  allowedProviders: ModelProviderName[];
  allowSubscriptionProviders: boolean;
  providerPolicy?: ProviderPolicy;
  schedulePolicy: SchedulePolicyConfig;
  generalAgent?: GeneralAgentConfig;
  longRunningJobs?: LongRunningJobsConfig;
}

export interface LlmConfig {
  openaiApiKey?: string;
  openaiProxyUrl?: string;
  provider?: ModelProviderName;
  deepseekApiKey?: string;
  deepseekBaseUrl: string;
  deepseekModel: string;
  deepseekTimeoutMs: number;
  contextWindowTokens?: number;
  runtimeContextBudgetTokens?: number;
  contextCompressionThresholdRatio?: number;
  generalMaxOutputTokens?: number;
  routeMaxOutputTokens?: number;
}

export interface GraphConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  driveId: string;
  pptFolderItemId: string;
  sheetMusicAllowedExtensions: string[];
  allowedExtensions: string[];
  defaultIncludePdf: boolean;
  linkType: "view" | "edit" | "embed";
  linkScope: "anonymous" | "organization";
}

export interface NotionConfig {
  token: string;
  databaseId: string;
  properties: {
    date: string;
    meeting: string;
    role: string;
    person: string;
  };
}

export interface WikipediaConfig {
  userAgent: string;
  timeoutMs: number;
}

export type BookingRelay = {
  profile: "vehicle" | "venue";
  botId: string;
  secret: string;
  deployment: "hhc-line-function-bot" | "hhc-line-function-bot-test";
};

export interface AppConfig {
  lineHarnessHandoff?: boolean;
  bookingRelays?: BookingRelay[];
  redisRecoveryCutoffMs?: number;
  serviceName: string;
  host: string;
  port: number;
  timeZone: string;
  healthPath: string;
  readyPath?: string;
  maxBodyBytes: number;
  attachments: AttachmentConfig;
  profiles: BotProfileConfig[];
  llm: LlmConfig;
  knowledge?: KnowledgeConfig;
  graph?: GraphConfig;
  notion?: NotionConfig;
  wikipedia?: WikipediaConfig;
  redis?: RedisConfig;
  database?: DatabaseConfig;
  access?: AccessConfig;
  rateLimit?: RateLimitConfig;
  lastErrors?: LastErrorsConfig;
  observability?: ObservabilityConfig;
  account?: AccountServiceConfig;
  asset?: AssetServiceConfig;
  operations?: { baseUrl: string; token: string };
  cms?: { baseUrl: string; token: string };
  mediaSync?: MediaSyncConfig;
  audit?: AuditConfig;
}

export interface AccountServiceConfig {
  baseUrl: string;
  timeoutMs: number;
  privateToken?: string;
}

export interface AssetWorkloadAuth {
  audience: string;
  clientId: string;
}

export interface AssetServiceConfig {
  workloadAuth?: AssetWorkloadAuth;
  baseUrl: string;
  timeoutMs: number;
}

export interface MediaSyncConfig {
  lifecycleEnabled?: boolean;
  gatewayCallerAppId: string;
  appApiToken: string;
  gatewayPrivateToken?: string;
}

export interface AuditConfig {
  dispatchEnabled: boolean;
  appId: "audit-log" | "audit-log-test";
  token?: string;
  daprHttpPort: number;
  privateBaseUrl?: string;
}

export interface ObservabilityConfig {
  hmacKey?: string;
}

export interface KnowledgeConfig {
  notionToken: string;
  embedding: {
    provider: "azure_openai";
    apiKey: string;
    endpoint: string;
    deployment: "text-embedding-3-small";
    apiVersion: "2024-10-21";
    model: "text-embedding-3-small";
    dimensions: 1536;
    batchSize: number;
    timeoutMs: number;
  };
}

export interface AttachmentConfig {
  maxBytes: number;
  lineDownloadTimeoutMs: number;
  scanQueueUrl?: string;
}

export interface RedisConfig {
  url: string;
  keyPrefix: string;
}

export interface DatabaseConfig {
  url: string;
  ssl: boolean;
}

export interface AccessConfig {
  registrationInviteCodeTtlMinutes: number;
  confirmationTtlMinutes: number;
}

export interface RateLimitConfig {
  groupMaxRequests?: number;
  enabled: boolean;
  windowMs: number;
  maxRequests: number;
}

export interface LastErrorsConfig {
  maxEntries: number;
}

export type DependencyName = "postgres" | "redis" | "embedding" | "graph" | "notion";

export type DependencyStatusValue = "ok" | "degraded" | "missing" | "error";

export interface DependencyStatus {
  configured: boolean;
  status: DependencyStatusValue;
  latencyMs?: number;
  message?: string;
}

export interface NamedDependencyStatus extends DependencyStatus {
  name: DependencyName;
}

export interface PublicReadinessResult {
  service: string;
  status: "ok" | "error";
  database: {
    postgres: DependencyStatus;
    redis: DependencyStatus;
  };
}

export interface AppDiagnostics {
  checkPublicReadiness(): Promise<PublicReadinessResult>;
  formatAdminDiagnostics(): Promise<string>;
}

export interface LineWebhookPayload {
  destination?: string;
  events: LineWebhookEvent[];
}

export type LineWebhookEvent = LineEvent | LineAccountLinkEvent;

export interface LineEvent {
  type: string;
  timestamp?: number;
  webhookEventId?: string;
  deliveryContext?: { isRedelivery?: boolean };
  replyToken?: string;
  source: LineSource;
  unsend?: { messageId?: string };
  message?: LineMessage;
  postback?: LinePostback;
}

export interface LineAccountLinkEvent {
  type: "accountLink";
  webhookEventId?: string;
  deliveryContext?: { isRedelivery?: boolean };
  replyToken?: string;
  source?: LineSource;
  link?: {
    result?: string;
    nonce?: string;
  };
}

export interface LinePostback {
  data?: string;
  params?: Record<string, string>;
}

export interface LineSource {
  type: "group" | "user" | "room" | string;
  userId?: string;
  groupId?: string;
  roomId?: string;
}

export interface LineMessage {
  quotedMessageId?: string;
  type: string;
  id?: string;
  text?: string;
  fileName?: string;
  fileSize?: number;
  contentProvider?: {
    type?: string;
    originalContentUrl?: string;
    previewImageUrl?: string;
  };
  mention?: {
    mentionees?: Array<{
      type?: string;
      userId?: string;
      isSelf?: boolean;
    }>;
  };
}

export interface ChatProviderRequest {
  prompt: string;
  profileName: string;
  text: string;
  enabledFunctions: CapabilityName[];
  signal?: AbortSignal;
}

export interface ChatProvider {
  providerName?: ModelProviderName;
  capabilities?: ProviderCapabilities;
  providerNameForProfile?(profileName: string): ModelProviderName;
  completeJson(request: ChatProviderRequest): Promise<string>;
}

export interface TextGenerationRequest {
  prompt: string;
  profileName: string;
  text: string;
  category?: SmallTalkCategory;
  maxChars?: number;
}

export interface TextGenerationProvider {
  providerName?: ModelProviderName;
  capabilities?: ProviderCapabilities;
  providerNameForProfile?(profileName: string): ModelProviderName;
  completeText(request: TextGenerationRequest): Promise<string>;
}

export interface LineReplyReceipt {
  sentMessages: Array<{ id: string; text: string }>;
}

export interface LineReplyClient {
  replyText(
    replyToken: string,
    text: string,
    options?: LineReplyOptions
  ): Promise<LineReplyReceipt | void>;
}

export interface LineAccountLinkClient {
  issueLinkToken(userId: string): Promise<string>;
}

export interface LineIdentityClient {
  getUserDisplayName(userId: string): Promise<string | undefined>;
  getGroupDisplayName(groupId: string): Promise<string | undefined>;
}

export interface DriveItem {
  id: string;
  driveId?: string;
  name: string;
  webUrl?: string;
  path?: string;
  isFolder?: boolean;
  deleted?: boolean;
  remoteItem?: {
    id?: string;
    name?: string;
    parentReference?: {
      driveId?: string;
      path?: string;
    };
  };
}

export interface GraphDriveClient {
  listFolderChildren(driveId: string, folderItemId: string): Promise<DriveItem[]>;
  listFolderFilesRecursive?(driveId: string, folderItemId: string): Promise<DriveItem[]>;
  listFolderDelta?(
    driveId: string,
    folderItemId: string,
    deltaLink?: string
  ): Promise<{ items: DriveItem[]; deltaLink: string }>;
  getItemByPath?(driveId: string, path: string): Promise<DriveItem | undefined>;
  getItemById?(driveId: string, itemId: string): Promise<DriveItem | undefined>;
  createSharingLink(driveId: string, itemId: string, expirationDateTime: string): Promise<string>;
  uploadFile?(
    driveId: string,
    parentItemId: string,
    fileName: string,
    data: Uint8Array,
    contentType: string
  ): Promise<DriveItem>;
  ensureFolder?(driveId: string, parentItemId: string, name: string): Promise<DriveItem>;
  deleteItem?(driveId: string, itemId: string): Promise<void>;
}

export type GraphReferenceUnavailableReason =
  "validator_unavailable" | "item_missing" | "item_deleted" | "validation_failed";

export type ValidatedSharingLinkResult =
  | { status: "available"; item: DriveItem; link: string }
  | {
      status: "unavailable";
      reason: GraphReferenceUnavailableReason;
      item?: undefined;
      link?: undefined;
    };

export interface LineContent {
  data: Uint8Array;
  contentType?: string;
}

export interface LineContentStream {
  stream: Readable;
  contentType?: string;
}

export interface BinaryReadLimits {
  maxBytes: number;
  timeoutMs: number;
}

export interface LineContentClient {
  getMessageContent(
    messageId: string,
    profile: Pick<BotProfileConfig, "name" | "channelAccessToken">,
    limits: BinaryReadLimits
  ): Promise<LineContent>;
  getMessageContentStream?(
    messageId: string,
    profile: Pick<BotProfileConfig, "name" | "channelAccessToken">
  ): Promise<LineContentStream>;
  getMessageContentTranscodingStatus?(
    messageId: string,
    profile: Pick<BotProfileConfig, "name" | "channelAccessToken">
  ): Promise<"processing" | "succeeded" | "failed">;
}

export interface NotionPage {
  id: string;
  properties: Record<string, unknown>;
}

export interface NotionDatabaseClient {
  queryDatabase(databaseId: string, query?: JsonRecord): Promise<NotionPage[]>;
}

export function isCapabilityName(value: string): value is CapabilityName {
  return (CAPABILITY_NAMES as readonly string[]).includes(value);
}

export function isSystemActionName(value: string): value is SystemActionName {
  return (SYSTEM_ACTION_NAMES as readonly string[]).includes(value);
}

export function isAdminActionName(value: string): value is AdminActionName {
  return (ADMIN_ACTION_NAMES as readonly string[]).includes(value);
}
