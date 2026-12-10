/** Wire contract shared by the engine, the desktop UI and peer devices. Single source of truth. */
import { z } from "zod";

export const PROTOCOL_VERSION = 1;

/** Hard limits from the AskUserQuestion tool contract: 1–4 questions, 2–4 options each. */
export const MAX_QUESTIONS_PER_CALL = 4;
export const MAX_OPTIONS_PER_QUESTION = 4;
const MAX_LABELS = 16;
const MAX_LABEL_LENGTH = 48;
const MAX_NAME_LENGTH = 120;
const MAX_PROMPT_LENGTH = 200_000;
const MAX_PROJECTS = 100;
const MAX_ENVIRONMENTS_PER_PROJECT = 20;
const MAX_VARIABLES_PER_ENVIRONMENT = 100;
const MAX_ENV_VALUE_LENGTH = 10_000;

/** Stand-in for a secret the engine never sends to peers; sending it back means "unchanged". */
export const REDACTED_SECRET = "[REDACTED]******";

// ── Session status ───────────────────────────────────────────────────────────

export const SessionStatus = z.enum([
  "starting",
  "running",
  "waiting_input",
  "waiting_permission",
  "idle",
  "done",
  "error",
  "usage_limit",
  "deferred",
]);
export type SessionStatus = z.infer<typeof SessionStatus>;

/** Statuses that need a human; the session list pins these to the top. */
export const ATTENTION_STATUSES: readonly SessionStatus[] = [
  "waiting_input",
  "waiting_permission",
  "usage_limit",
  "deferred",
];

/** How the session entered the hub: launched by the engine, or observed through Claude Code hooks. */
export const SessionOrigin = z.enum(["app", "hook"]);
export type SessionOrigin = z.infer<typeof SessionOrigin>;

export const PermissionMode = z.enum(["default", "acceptEdits", "plan", "dontAsk", "auto"]);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const EndReason = z.enum([
  "completed",
  "stopped_by_user",
  "error",
  "usage_limit",
  "auth_blocked",
  "max_turns",
  "budget_exhausted",
  "engine_restart",
  "process_exit",
]);
export type EndReason = z.infer<typeof EndReason>;

export const UsageLimitInfo = z.object({
  kind: z.enum(["rejected", "overage"]),
  resetsAt: z.number().int().nullable(),
  limitType: z.string().nullable(),
  detectedAt: z.number().int(),
});
export type UsageLimitInfo = z.infer<typeof UsageLimitInfo>;

/**
 * declared: HUB_ENV of the run, or chosen when the hub started it · inferred: guessed from the prompt because
 * nothing declared one · owner: set (or cleared) by hand, never guessed over.
 */
export const EnvironmentSource = z.enum(["declared", "inferred", "owner"]);
export type EnvironmentSource = z.infer<typeof EnvironmentSource>;

export const SessionSummary = z.object({
  id: z.string().uuid(),
  name: z.string(),
  labels: z.array(z.string()),
  cwd: z.string(),
  profileId: z.string(),
  model: z.string().nullable(),
  permissionMode: z.string().nullable(),
  origin: SessionOrigin,
  status: SessionStatus,
  endReason: EndReason.nullable(),
  errorMessage: z.string().nullable(),
  usageLimit: UsageLimitInfo.nullable(),
  createdAt: z.number().int(),
  lastActivityAt: z.number().int(),
  costUsd: z.number(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  openRequests: z.number().int(),
  lastMessagePreview: z.string().nullable(),
  /** True while a live process can take input; false means a message triggers --resume. */
  live: z.boolean(),
  /** The turn ended on a plain-text question (no AskUserQuestion card); a message answers it. */
  awaitingReply: z.boolean(),
  /**
   * Messages written while the session could not take them (an external claude -p process is still running,
   * or the hub process is closing). They are sent, in order, as soon as the session can continue.
   */
  queuedMessages: z.array(z.string()).default([]),
  /** Test environment the session ran against ("dev", "next"); null when none was given. Absent from 0.2.x engines. */
  environment: z.string().nullable().default(null),
  /** Where `environment` came from; null when nothing set it. Absent from engines before 0.5. */
  environmentSource: EnvironmentSource.nullable().default(null),
  /**
   * A turn ended (an answer, a question, a block, an error) and the owner has not marked the session
   * "Tamamlandı" since. Absent from engines before 0.6: read a missing value as false.
   */
  needsReview: z.boolean().default(false),
});
export type SessionSummary = z.infer<typeof SessionSummary>;

// ── Attachments ──────────────────────────────────────────────────────────────

/** What a message may carry: screenshots and images, PDFs, and plain-text files (code, logs, notes). */
export const IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const ATTACHMENT_MEDIA_TYPES = [...IMAGE_MEDIA_TYPES, "application/pdf", "text/plain"] as const;
export const AttachmentMediaType = z.enum(ATTACHMENT_MEDIA_TYPES);
export type AttachmentMediaType = z.infer<typeof AttachmentMediaType>;

/** Per-file limits (decoded bytes): the model's own image limit, a PDF that fits a request, a readable text. */
export const MAX_ATTACHMENT_BYTES: Record<AttachmentMediaType, number> = {
  "image/png": 5 * 1024 * 1024,
  "image/jpeg": 5 * 1024 * 1024,
  "image/gif": 5 * 1024 * 1024,
  "image/webp": 5 * 1024 * 1024,
  "application/pdf": 20 * 1024 * 1024,
  "text/plain": 1024 * 1024,
};
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
/** All attachments of one message together; base64 of it still fits a paired device's request. */
export const MAX_ATTACHMENT_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_ATTACHMENT_NAME_LENGTH = 255;
/** Base64 of the largest file allowed (4 characters per 3 bytes, rounded up). */
const MAX_ATTACHMENT_BASE64_LENGTH = Math.ceil((20 * 1024 * 1024) / 3) * 4;

/** A file as a client sends it with a message. The engine checks its bytes against the type and limits. */
export const AttachmentInput = z.object({
  name: z.string().trim().min(1).max(MAX_ATTACHMENT_NAME_LENGTH),
  mediaType: AttachmentMediaType,
  /** The file's bytes, base64. */
  data: z.string().min(1).max(MAX_ATTACHMENT_BASE64_LENGTH),
});
export type AttachmentInput = z.infer<typeof AttachmentInput>;

const AttachmentList = z.array(AttachmentInput).max(MAX_ATTACHMENTS_PER_MESSAGE);

/** A stored attachment as the timeline lists it; its bytes come from `sessions.attachment`. */
export const AttachmentRef = z.object({
  id: z.string().uuid(),
  name: z.string(),
  mediaType: AttachmentMediaType,
  size: z.number().int(),
});
export type AttachmentRef = z.infer<typeof AttachmentRef>;

/** `data` of a "user_message" timeline event that carried attachments. */
export interface UserMessageData {
  attachments: AttachmentRef[];
}

/** Capabilities an engine announces in EngineInfo.features, so a client never sends what would be dropped. */
export const ENGINE_FEATURES = { attachments: "attachments" } as const;

// ── Timeline ─────────────────────────────────────────────────────────────────

export const TimelineKind = z.enum([
  "user_message",
  "assistant_text",
  "thinking",
  "tool_use",
  "tool_result",
  "request_opened",
  "request_closed",
  "status",
  "result",
  "error",
  "notice",
]);
export type TimelineKind = z.infer<typeof TimelineKind>;

export const TimelineEvent = z.object({
  seq: z.number().int(),
  sessionId: z.string().uuid(),
  ts: z.number().int(),
  kind: TimelineKind,
  /** Display text, already masked when it leaves the device. */
  text: z.string(),
  toolName: z.string().nullable(),
  toolUseId: z.string().nullable(),
  /** Set for events inside a subagent: the id of the Agent/Task tool call that spawned it. */
  parentToolUseId: z.string().nullable(),
  /** Structured details (tool input, result stats). Masked on egress. */
  data: z.unknown().nullable(),
});
export type TimelineEvent = z.infer<typeof TimelineEvent>;

/** `data` of a "status" event that tracks a subagent (parentToolUseId = its Agent tool call). */
export interface SubagentStatusData {
  subagent: {
    state: "started" | "progress" | "completed" | "failed" | "stopped";
    description: string;
    subagentType: string | null;
    summary: string | null;
    toolUses: number | null;
    totalTokens: number | null;
  };
}

/** Tool names that spawn a subagent. */
export const SUBAGENT_TOOLS: readonly string[] = ["Agent", "Task"];

// ── Pending requests (questions + permissions) ───────────────────────────────

export const QuestionOption = z.object({
  label: z.string(),
  description: z.string().optional(),
});
export const Question = z.object({
  question: z.string(),
  header: z.string(),
  options: z.array(QuestionOption).min(2).max(MAX_OPTIONS_PER_QUESTION),
  multiSelect: z.boolean(),
});
export type Question = z.infer<typeof Question>;

export const RequestState = z.enum(["open", "answered", "expired", "deferred", "cancelled"]);
export type RequestState = z.infer<typeof RequestState>;

export const PendingRequest = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  kind: z.enum(["question", "permission"]),
  toolName: z.string(),
  toolUseId: z.string().nullable(),
  /** Masked preview of the tool input for permission cards. */
  inputPreview: z.string(),
  questions: z.array(Question).max(MAX_QUESTIONS_PER_CALL).nullable(),
  /** Whether "always allow in this session" can be offered. */
  canAllowForSession: z.boolean(),
  blockedPath: z.string().nullable(),
  /** Set when a subagent (not the main conversation) asked. */
  agentId: z.string().nullable(),
  state: RequestState,
  createdAt: z.number().int(),
  expiresAt: z.number().int().nullable(),
  policy: z.lazy(() => WaitPolicy),
});
export type PendingRequest = z.infer<typeof PendingRequest>;

export const QuestionAnswer = z.object({
  kind: z.literal("question"),
  /** Keyed by question text. multiSelect answers are arrays of labels; free text is a plain string. */
  answers: z.record(z.string(), z.union([z.string().min(1), z.array(z.string().min(1)).min(1)])),
});
export const PermissionAnswer = z.object({
  kind: z.literal("permission"),
  decision: z.enum(["allow", "allow_session", "deny"]),
  message: z.string().max(2000).optional(),
});
export const RequestAnswer = z.discriminatedUnion("kind", [QuestionAnswer, PermissionAnswer]);
export type RequestAnswer = z.infer<typeof RequestAnswer>;

// ── Policies & settings ──────────────────────────────────────────────────────

export const WaitPolicy = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("wait") }),
  z.object({ mode: z.literal("deny_after"), minutes: z.number().int().min(1).max(10_080) }),
  z.object({ mode: z.literal("defer_after"), minutes: z.number().int().min(1).max(10_080) }),
]);
export type WaitPolicy = z.infer<typeof WaitPolicy>;

export const WebhookEvent = z.enum([
  "session.started",
  "session.waiting",
  "session.completed",
  "session.error",
  "session.usage_limit",
  "session.deferred",
]);
export type WebhookEvent = z.infer<typeof WebhookEvent>;

export const WebhookConfig = z.object({
  id: z.string().uuid(),
  url: z.string().url(),
  events: z.array(WebhookEvent).min(1),
  /** HMAC-SHA256 signing secret; never echoed back to peers. */
  secret: z.string().min(16).max(256),
  enabled: z.boolean(),
});
export type WebhookConfig = z.infer<typeof WebhookConfig>;

/** A Claude Code login on this machine: a CLAUDE_CONFIG_DIR (null = the CLI default, ~/.claude). */
export const ClaudeProfile = z.object({
  id: z.string().min(1).max(40).regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(1).max(60),
  configDir: z.string().min(1).nullable(),
});
export type ClaudeProfile = z.infer<typeof ClaudeProfile>;

export const DEFAULT_PROFILE_ID = "default";

/** Variables that switch Claude Code away from the subscription login. Never forwarded to sessions. */
export const AUTH_ENV_VARS: readonly string[] = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "AWS_BEARER_TOKEN_BEDROCK",
  "CLAUDE_CONFIG_DIR",
];

/** The variable that names a session's environment, read from `claude -p` scripts and set for app sessions. */
export const ENVIRONMENT_ENV_VAR = "HUB_ENV";
/** Variables starting with this prefix belong to the hub itself and cannot be set per environment. */
const RESERVED_ENV_PREFIX = "HUB_";

const EnvName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);

/** Name of a test environment as typed in scripts (HUB_ENV=dev): letters, digits, ".", "_" and "-". */
export const EnvironmentName = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u, "only letters, digits, '.', '_' and '-'");

export const EnvironmentVariable = z.object({
  name: EnvName.refine((name) => !AUTH_ENV_VARS.includes(name.toUpperCase()), { message: "auth and provider variables cannot be set" }).refine(
    (name) => !name.toUpperCase().startsWith(RESERVED_ENV_PREFIX),
    { message: `${RESERVED_ENV_PREFIX}* variables are reserved for Session Hub` },
  ),
  value: z.string().max(MAX_ENV_VALUE_LENGTH),
  /** Never sent to paired devices and masked in everything that leaves this device. */
  secret: z.boolean(),
});
export type EnvironmentVariable = z.infer<typeof EnvironmentVariable>;

/** A work item state as the tracker writes it ("Resolved", "Next Merged"). */
export const WorkItemState = z.string().trim().min(1).max(64);
const MAX_WORK_ITEM_STATES = 10;

/** One environment of a project (dev, next…): sessions started in it get its variables. */
export const ProjectEnvironment = z.object({
  id: z.string().uuid(),
  name: EnvironmentName,
  variables: z.array(EnvironmentVariable).max(MAX_VARIABLES_PER_ENVIRONMENT),
  /**
   * Work item states tested in this environment (an item "Resolved" is tested on dev, "Next Merged" on next).
   * Taught to Claude, and read from prompts that state them. Absent before 0.5; read as `?? []`.
   */
  workItemStates: z.array(WorkItemState).max(MAX_WORK_ITEM_STATES).optional(),
});
export type ProjectEnvironment = z.infer<typeof ProjectEnvironment>;

/** A named working directory with its environments; sessions belong to it by their working directory. */
export const Project = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  directory: z.string().min(1).max(4096),
  environments: z.array(ProjectEnvironment).max(MAX_ENVIRONMENTS_PER_PROJECT),
});
export type Project = z.infer<typeof Project>;

export const EngineSettings = z.object({
  profiles: z.array(ClaudeProfile).min(1),
  defaultProfileId: z.string(),
  allowedDirectories: z.array(z.string()),
  defaultWaitPolicy: WaitPolicy,
  /** Minutes a finished session keeps its process warm before closing. */
  warmIdleMinutes: z.number().int().min(0).max(240),
  /** Stop and ask when the subscription starts spending usage credits. */
  pauseOnOverage: z.boolean(),
  /** Explicit owner approval to run with a non-subscription auth method. */
  allowNonSubscriptionAuth: z.boolean(),
  /** Peers receive status and metadata only, never tool inputs/outputs. */
  summaryOnlyForPeers: z.boolean(),
  /**
   * Sessions whose last activity is older than this many days are deleted with their timeline; null keeps
   * them forever. Running sessions and sessions waiting for the owner are never deleted. Absent before 0.5.
   */
  sessionRetentionDays: z.number().int().min(1).max(3650).nullable(),
  /** The session list moves quiet sessions older than this many days under "Arşiv". Absent before 0.5. */
  archiveAfterDays: z.number().int().min(1).max(365),
  claudePath: z.string().nullable(),
  /** Model for new sessions unless the start request names one; null = the profile's own default. */
  defaultModel: z.string().trim().min(1).max(100).nullable(),
  defaultPermissionMode: PermissionMode,
  /** Ask app sessions to use AskUserQuestion (a card in the hub) instead of plain-text questions. */
  askViaTool: z.boolean(),
  /** A desktop notification when a session's turn ends (finished or failed). Absent before 0.6: read as true. */
  notifyOnTurnEnd: z.boolean(),
  webhooks: z.array(WebhookConfig),
  /** Absent from 0.2.x engines; read it as `settings.projects ?? []` for paired devices. */
  projects: z.array(Project).max(MAX_PROJECTS),
});
export type EngineSettings = z.infer<typeof EngineSettings>;

/** Read for engines that do not send `archiveAfterDays` yet. */
export const DEFAULT_ARCHIVE_AFTER_DAYS = 2;

export const DEFAULT_SETTINGS: EngineSettings = {
  profiles: [{ id: DEFAULT_PROFILE_ID, name: "Default", configDir: null }],
  defaultProfileId: DEFAULT_PROFILE_ID,
  allowedDirectories: [],
  defaultWaitPolicy: { mode: "wait" },
  warmIdleMinutes: 10,
  pauseOnOverage: true,
  allowNonSubscriptionAuth: false,
  summaryOnlyForPeers: false,
  sessionRetentionDays: null,
  archiveAfterDays: DEFAULT_ARCHIVE_AFTER_DAYS,
  claudePath: null,
  defaultModel: null,
  defaultPermissionMode: "auto",
  askViaTool: true,
  notifyOnTurnEnd: true,
  webhooks: [],
  projects: [],
};

// ── Commands ─────────────────────────────────────────────────────────────────

const Label = z.string().trim().min(1).max(MAX_LABEL_LENGTH);

export const StartSessionParams = z.object({
  cwd: z.string().min(1),
  prompt: z.string().min(1).max(MAX_PROMPT_LENGTH),
  name: z.string().trim().max(MAX_NAME_LENGTH).optional(),
  profileId: z.string().optional(),
  labels: z.array(Label).max(MAX_LABELS).default([]),
  appendSystemPrompt: z.string().max(MAX_PROMPT_LENGTH).optional(),
  /** Omitted: the engine's defaultPermissionMode. */
  permissionMode: PermissionMode.optional(),
  model: z.string().max(100).optional(),
  allowedTools: z.array(z.string().max(200)).max(200).optional(),
  disallowedTools: z.array(z.string().max(200)).max(200).optional(),
  /** Extra environment for the session. Auth/provider variables are rejected (see AUTH_ENV_VARS). */
  env: z
    .record(EnvName, z.string().max(MAX_ENV_VALUE_LENGTH))
    .refine((env) => Object.keys(env).every((name) => !AUTH_ENV_VARS.includes(name.toUpperCase())), {
      message: "auth and provider variables cannot be passed to a session",
    })
    .optional(),
  maxTurns: z.number().int().min(1).max(10_000).optional(),
  maxBudgetUsd: z.number().positive().max(10_000).optional(),
  waitPolicy: WaitPolicy.optional(),
  /** Environment to run in; a project environment of that name adds its variables. HUB_ENV is always set. */
  environment: EnvironmentName.optional(),
  /** Files sent with the first prompt. Engines without the "attachments" feature drop them. */
  attachments: AttachmentList.optional(),
});
export type StartSessionParams = z.input<typeof StartSessionParams>;

export const ListSessionsParams = z.object({
  status: z.array(SessionStatus).optional(),
  label: z.string().optional(),
  /** Case-insensitive environment name. */
  environment: z.string().optional(),
  limit: z.number().int().min(1).max(500).default(200),
  /**
   * The next page of an older list: sessions ordered after the last one received, given by its last activity
   * (ms) and id, so sessions that share a millisecond are never skipped. Ignored before 0.5.
   */
  before: z.object({ lastActivityAt: z.number().int(), id: z.string() }).optional(),
});

export const TimelineParams = z.object({
  sessionId: z.string().uuid(),
  afterSeq: z.number().int().min(0).default(0),
  /**
   * Pages backwards instead: the newest `limit` events with a seq below this, oldest first. Pass
   * TIMELINE_END for the latest page. Engines before 0.4.1 ignore it and page forward from afterSeq.
   */
  beforeSeq: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).max(2000).default(500),
});
export type TimelineParams = z.infer<typeof TimelineParams>;

/** `beforeSeq` that asks for the newest page of a timeline. */
export const TIMELINE_END = Number.MAX_SAFE_INTEGER;

export const AnswerParams = z.object({
  sessionId: z.string().uuid(),
  requestId: z.string().uuid(),
  answer: RequestAnswer,
});

export const MessageParams = z
  .object({
    sessionId: z.string().uuid(),
    /** May be empty when the message is only attachments (a screenshot). */
    text: z.string().max(MAX_PROMPT_LENGTH),
    /** Engines without the "attachments" feature drop them; clients check EngineInfo.features first. */
    attachments: AttachmentList.optional(),
  })
  .refine((params) => params.text.trim() !== "" || (params.attachments?.length ?? 0) > 0, { message: "A message needs text or an attachment", path: ["text"] });

export const SessionIdParams = z.object({ sessionId: z.string().uuid() });

/** Change a session's model or permission mode; applied live when the process runs, kept for resumes. */
export const ConfigureSessionParams = z.object({
  sessionId: z.string().uuid(),
  model: z.string().trim().min(1).max(100).nullable().optional(),
  permissionMode: PermissionMode.optional(),
});

export const UpdateSessionParams = z.object({
  sessionId: z.string().uuid(),
  name: z.string().trim().max(MAX_NAME_LENGTH).optional(),
  labels: z.array(Label).max(MAX_LABELS).optional(),
  /** null moves the session out of any environment. */
  environment: EnvironmentName.nullable().optional(),
});

// ── Slash commands and skills ────────────────────────────────────────────────

/** One entry of the `/` menu: a Claude Code built-in command, or a skill / custom command of a profile. */
export const CatalogCommand = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string(),
  /** Claude Code's own command; false for skills and commands defined by the user, a project or a plugin. */
  builtin: z.boolean(),
});
export type CatalogCommand = z.infer<typeof CatalogCommand>;

export const CatalogParams = z.object({
  profileId: z.string().optional(),
  /** Adds the project's own skills; must be inside an allowed directory. */
  cwd: z.string().min(1).max(4096).optional(),
  /** Skip the cache (the owner just added a skill). */
  refresh: z.boolean().optional(),
});
export type CatalogParams = z.infer<typeof CatalogParams>;

export const Catalog = z.object({
  profileId: z.string(),
  cwd: z.string().nullable(),
  commands: z.array(CatalogCommand),
  fetchedAt: z.number().int(),
});
export type Catalog = z.infer<typeof Catalog>;

/** Every RPC method, its params schema. Results are typed in RpcResults. */
export const RpcSchemas = {
  "engine.info": z.object({}),
  "sessions.list": ListSessionsParams,
  "sessions.get": SessionIdParams,
  "sessions.timeline": TimelineParams,
  "sessions.requests": SessionIdParams,
  "sessions.start": StartSessionParams,
  "sessions.message": MessageParams,
  "sessions.answer": AnswerParams,
  "sessions.stop": SessionIdParams,
  "sessions.update": UpdateSessionParams,
  "sessions.configure": ConfigureSessionParams,
  "sessions.clearQueue": SessionIdParams,
  /** Removes a session and its timeline. Refused while its process runs; stop it first. Absent from 0.2.x engines. */
  "sessions.delete": SessionIdParams,
  /** Resumes with the queued messages now instead of waiting for the claude -p process to report its end. */
  "sessions.sendQueued": SessionIdParams,
  /** The owner looked at what the session did ("Tamamlandı"): it stops asking for review until a turn ends again. */
  "sessions.acknowledge": SessionIdParams,
  "catalog.list": CatalogParams,
  /** How many sessions a retention of `days` would delete right now (the settings page confirms with it). */
  "sessions.expiredCount": z.object({ days: z.number().int().min(1).max(3650) }),
  /** The bytes of one attachment a message carried. Refused to paired devices in summary-only mode. */
  "sessions.attachment": z.object({ sessionId: z.string().uuid(), attachmentId: z.string().uuid() }),
  /**
   * The variables of the environment `environment` of the project holding `cwd`, secrets included, for
   * `hubctl run --env`. Local callers only: never a paired device.
   */
  "environments.resolve": z.object({ cwd: z.string().min(1).max(4096), environment: EnvironmentName }),
  /** What a run started outside the app (`hubctl run`) takes from the app's settings when it does not say. */
  "runs.defaults": z.object({}),
  "settings.get": z.object({}),
  "settings.update": EngineSettings.partial(),
  "hooks.status": z.object({}),
  "hooks.install": z.object({ profileId: z.string() }),
  "hooks.uninstall": z.object({ profileId: z.string() }),
  "auth.refresh": z.object({}),
  "audit.list": z.object({ limit: z.number().int().min(1).max(1000).default(200) }),
} as const;
export type RpcMethod = keyof typeof RpcSchemas;
/** Params a caller sends for a method (defaults may be omitted). */
export type RpcParams<M extends RpcMethod> = z.input<(typeof RpcSchemas)[M]>;

export const AuthState = z.object({
  profileId: z.string(),
  method: z.enum(["subscription", "api_key", "third_party", "unknown", "not_logged_in"]),
  detail: z.string(),
  checkedAt: z.number().int(),
});
export type AuthState = z.infer<typeof AuthState>;

export const EngineInfo = z.object({
  protocolVersion: z.number().int(),
  engineVersion: z.string(),
  hostname: z.string(),
  platform: z.string(),
  claudePath: z.string().nullable(),
  claudeVersion: z.string().nullable(),
  auth: z.array(AuthState),
  apiPort: z.number().int().nullable(),
  /** Optional capabilities (ENGINE_FEATURES); absent from engines before 0.5. */
  features: z.array(z.string()).optional(),
});
export type EngineInfo = z.infer<typeof EngineInfo>;

export const HooksStatus = z.object({
  hubctlPath: z.string().nullable(),
  profiles: z.array(
    z.object({
      profileId: z.string(),
      installed: z.boolean(),
      settingsPath: z.string(),
      /** broken: a hook is missing or runs a hubctl that no longer exists. Absent from 0.1.x engines. */
      health: z.enum(["not_installed", "ok", "broken"]).optional(),
    }),
  ),
});
export type HooksStatus = z.infer<typeof HooksStatus>;

export const AuditEntry = z.object({
  id: z.number().int(),
  ts: z.number().int(),
  actor: z.string(),
  action: z.string(),
  sessionId: z.string().nullable(),
  requestId: z.string().nullable(),
  detail: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

/** An environment as a run gets it. `defined` is false when the project has no environment of that name. */
export interface ResolvedEnvironment {
  name: string;
  defined: boolean;
  variables: Record<string, string>;
}

/** Defaults a `hubctl run` applies to a claude -p run that leaves them out. Absent from engines before 0.6. */
export interface RunDefaults {
  permissionMode: PermissionMode;
}

export interface RpcResults {
  "engine.info": EngineInfo;
  "sessions.list": SessionSummary[];
  "sessions.get": SessionSummary;
  "sessions.timeline": TimelineEvent[];
  "sessions.requests": PendingRequest[];
  "sessions.start": SessionSummary;
  "sessions.message": SessionSummary;
  "sessions.answer": PendingRequest;
  "sessions.stop": SessionSummary;
  "sessions.update": SessionSummary;
  "sessions.configure": SessionSummary;
  "sessions.clearQueue": SessionSummary;
  "sessions.delete": { sessionId: string };
  "sessions.sendQueued": SessionSummary;
  "sessions.acknowledge": SessionSummary;
  "catalog.list": Catalog;
  "sessions.expiredCount": { count: number };
  "sessions.attachment": AttachmentRef & { data: string };
  "environments.resolve": ResolvedEnvironment;
  "runs.defaults": RunDefaults;
  "settings.get": EngineSettings;
  "settings.update": EngineSettings;
  "hooks.status": HooksStatus;
  "hooks.install": HooksStatus;
  "hooks.uninstall": HooksStatus;
  "auth.refresh": AuthState[];
  "audit.list": AuditEntry[];
}

// ── Events pushed by the engine ──────────────────────────────────────────────

export type EngineEvent =
  | { type: "session.upsert"; session: SessionSummary }
  | { type: "session.removed"; sessionId: string }
  | { type: "session.timeline"; event: TimelineEvent }
  | { type: "request.upsert"; request: PendingRequest }
  | { type: "notify"; title: string; body: string; sessionId: string | null }
  | { type: "engine.status"; info: EngineInfo };

// ── Transport envelopes (engine stdio / peer streams) ────────────────────────

/**
 * Access level of a paired device, chosen at pairing time and changeable locally afterwards.
 * read_only: observe · operator: also drive sessions · full: also change settings and hooks.
 */
export const PeerAccess = z.enum(["read_only", "operator", "full"]);
export type PeerAccess = z.infer<typeof PeerAccess>;

/** Who is calling: the local UI, a paired peer device, the local HTTP API (hubctl/automation). */
export const Caller = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("local") }),
  // `access` is stamped by the local shell from its own pairing store, never taken from the peer.
  z.object({ kind: z.literal("peer"), deviceId: z.string().min(1), deviceName: z.string(), access: PeerAccess }),
  z.object({ kind: z.literal("api") }),
]);
export type Caller = z.infer<typeof Caller>;

export const RpcRequestEnvelope = z.object({
  t: z.literal("req"),
  id: z.string().min(1).max(64),
  method: z.string(),
  params: z.unknown(),
  caller: Caller,
});
export type RpcRequestEnvelope = z.infer<typeof RpcRequestEnvelope>;

export const ErrorCode = z.enum([
  "BAD_REQUEST",
  "NOT_FOUND",
  "FORBIDDEN",
  "CONFLICT",
  "DIRECTORY_NOT_ALLOWED",
  "AUTH_BLOCKED",
  "CLAUDE_NOT_FOUND",
  "INTERNAL",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export type RpcResponseEnvelope =
  | { t: "res"; id: string; ok: true; result: unknown }
  | { t: "res"; id: string; ok: false; error: { code: ErrorCode; message: string } };

export type EventEnvelope = { t: "evt"; event: EngineEvent };

export type EngineOutbound = RpcResponseEnvelope | EventEnvelope | { t: "ready"; info: EngineInfo };
