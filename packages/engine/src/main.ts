/**
 * Engine entry point. Spawned by the desktop shell as a sidecar:
 *   node engine.mjs --data-dir <dir> [--hubctl <path>]
 * stdout carries JSON lines (EngineOutbound), stdin carries RPC requests, stderr carries logs.
 */
import { randomBytes } from "node:crypto";
import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import { hostname, platform } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { execFile } from "node:child_process";
import { getSessionMessages, query } from "@anthropic-ai/claude-agent-sdk";
import { ENGINE_FEATURES, PROTOCOL_VERSION, RpcRequestEnvelope, type AuthState, type ClaudeProfile, type EngineInfo, type EngineOutbound } from "@hub/protocol";
import { LocalApi } from "./api/http.ts";
import { apiKeySourceIsNonSubscription, authAllowsStart, buildChildEnv, claudeVersion, readAuthState, resolveClaudeExecutable } from "./claude.ts";
import { ReplayClock, systemClock } from "./clock.ts";
import { Store } from "./db.ts";
import { EngineError } from "./errors.ts";
import { EventBus, type LifecycleSink } from "./events.ts";
import { CompatLayer, type SessionUsage, type UsageReader } from "./hooks/compat.ts";
import { HOOK_SPOOL_DIR, drainHookSpool } from "./hooks/spool.ts";
import { AttachmentStore, ATTACHMENTS_DIR } from "./attachments.ts";
import { healHooks } from "./hooks/install.ts";
import { log } from "./log.ts";
import { peerEvent, RpcDispatcher } from "./rpc.ts";
import { SessionManager, type ClaudeHost } from "./sessions/manager.ts";
import { CatalogService } from "./catalog.ts";
import { SettingsService } from "./settings.ts";
import { WebhookDispatcher } from "./webhooks.ts";

declare const __HUB_VERSION__: string | undefined;
/** Injected by build.mjs from apps/desktop/package.json; "dev" when run unbundled. */
const ENGINE_VERSION = typeof __HUB_VERSION__ === "string" ? __HUB_VERSION__ : "dev";
const AUTH_CACHE_MS = 60_000;
const RETENTION_SWEEP_MS = 6 * 60 * 60 * 1000;
export const DISCOVERY_FILE = "engine.json";

function writeLine(message: EngineOutbound | { t: "pevt"; event: unknown }): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

/** Real ClaudeHost: caches the executable path and per-profile auth for a minute. */
class CliClaudeHost implements ClaudeHost {
  private exe: { path: string | null; at: number } | null = null;
  private readonly authCache = new Map<string, AuthState>();

  constructor(private readonly settings: SettingsService) {}

  async executable(): Promise<string | null> {
    const now = Date.now();
    if (this.exe && now - this.exe.at < AUTH_CACHE_MS) return this.exe.path;
    const resolved = await resolveClaudeExecutable(this.settings.get().claudePath);
    this.exe = { path: resolved, at: now };
    return resolved;
  }

  /** Runs `claude auth status` before every session start, as required; cached only for UI display. */
  async auth(profile: ClaudeProfile): Promise<AuthState> {
    const exe = await this.executable();
    if (!exe) return { profileId: profile.id, method: "unknown", detail: "Claude Code not found", checkedAt: Date.now() };
    const state = await readAuthState(exe, profile, this.settings.get().allowNonSubscriptionAuth, Date.now());
    this.authCache.set(profile.id, state);
    return state;
  }

  cachedAuth(): AuthState[] {
    return [...this.authCache.values()];
  }

  invalidate(): void {
    this.exe = null;
  }

  childEnv(profile: ClaudeProfile, extra: Record<string, string> | undefined): NodeJS.ProcessEnv {
    return buildChildEnv({ profile, allowNonSubscriptionAuth: this.settings.get().allowNonSubscriptionAuth, ...(extra ? { extra } : {}) });
  }

  allowsStart(auth: AuthState): boolean {
    return authAllowsStart(auth, this.settings.get().allowNonSubscriptionAuth);
  }

  isNonSubscriptionKeySource(apiKeySource: string): boolean {
    return apiKeySourceIsNonSubscription(apiKeySource);
  }
}

/** Repairs each profile's hub hooks after the app moved or was reinstalled; one bad settings file never stops the rest. */
async function healAllHooks(profiles: readonly ClaudeProfile[], hubctlPath: string, onHealed: (profile: ClaudeProfile) => void): Promise<void> {
  for (const profile of profiles) {
    try {
      if (await healHooks(profile, hubctlPath)) {
        log.info("hooks repaired", { profileId: profile.id });
        onHealed(profile);
      }
    } catch (err) {
      log.warn("hook repair failed", { profileId: profile.id, err });
    }
  }
}

/** Writes the API port and token for hubctl. The token file is owner-only. */
async function writeDiscovery(dataDir: string, port: number, token: string): Promise<void> {
  const file = path.join(dataDir, DISCOVERY_FILE);
  const temp = `${file}.tmp`;
  await writeFile(temp, JSON.stringify({ port, token, pid: process.pid, protocolVersion: PROTOCOL_VERSION }), { encoding: "utf8", mode: 0o600 });
  await chmod(temp, 0o600).catch(() => undefined); // no-op on Windows, where %APPDATA% is already per-user
  await rename(temp, file);
}

const USAGE_READ_TIMEOUT_MS = 20_000;

/** Helper mode: print token totals of one session (run with the profile's CLAUDE_CONFIG_DIR) and exit. */
async function printSessionUsage(sessionId: string, dir: string | undefined): Promise<void> {
  const messages = await getSessionMessages(sessionId, dir ? { dir } : {});
  const seen = new Set<string>();
  const usage: SessionUsage = { inputTokens: 0, outputTokens: 0, model: null };
  for (const entry of messages) {
    if (entry.type !== "assistant") continue;
    const message = entry.message as { id?: string; model?: string; usage?: Record<string, number | undefined> } | null;
    if (!message?.usage) continue;
    // A streamed reply is stored as several entries sharing one API message id and one usage record.
    const key = message.id ?? entry.uuid;
    if (seen.has(key)) continue;
    seen.add(key);
    usage.inputTokens += (message.usage.input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0);
    usage.outputTokens += message.usage.output_tokens ?? 0;
    usage.model ??= message.model ?? null;
  }
  process.stdout.write(JSON.stringify(usage));
}

/** Reads usage by running this engine in helper mode under the session's profile. */
function usageReader(allowNonSubscriptionAuth: () => boolean): UsageReader {
  return (sessionId, cwd, profile) =>
    new Promise((resolve) => {
      const script = process.argv[1];
      if (!script) {
        resolve(null);
        return;
      }
      execFile(
        process.execPath,
        ["--no-warnings=ExperimentalWarning", script, "--session-usage", sessionId, "--session-dir", cwd],
        { env: buildChildEnv({ profile, allowNonSubscriptionAuth: allowNonSubscriptionAuth() }), timeout: USAGE_READ_TIMEOUT_MS, windowsHide: true, encoding: "utf8" },
        (err, stdout) => {
          if (err) {
            log.warn("reading session usage failed", { sessionId, err });
            resolve(null);
            return;
          }
          try {
            resolve(JSON.parse(stdout) as SessionUsage);
          } catch {
            resolve(null);
          }
        },
      );
    });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "data-dir": { type: "string" },
      hubctl: { type: "string" },
      "api-port": { type: "string" },
      "session-usage": { type: "string" },
      "session-dir": { type: "string" },
    },
  });
  if (values["session-usage"]) {
    await printSessionUsage(values["session-usage"], values["session-dir"]);
    return;
  }
  const dataDir = values["data-dir"];
  if (!dataDir || !path.isAbsolute(dataDir)) throw new Error("--data-dir <absolute path> is required");
  await mkdir(dataDir, { recursive: true });

  const store = new Store(path.join(dataDir, "engine.sqlite"));
  const settings = new SettingsService(store);
  const bus = new EventBus();
  const claude = new CliClaudeHost(settings);
  const webhooks = new WebhookDispatcher(() => settings.get());
  const lifecycle: LifecycleSink = {
    lifecycle(event, session, lastMessage) {
      webhooks.lifecycle(event, session, lastMessage);
      // A turn that ends on a question or a card notifies on its own; these are the plain ends.
      if (!settings.get().notifyOnTurnEnd) return;
      if (event === "session.completed") bus.emit({ type: "notify", title: `${session.name} finished`, body: lastMessage?.slice(0, 200) ?? "Done", sessionId: session.id });
      if (event === "session.error") bus.emit({ type: "notify", title: `${session.name} failed`, body: lastMessage?.slice(0, 200) ?? "Error", sessionId: session.id });
    },
  };
  // Hook events kept while the engine was down are replayed at the time they happened (see hooks/spool.ts).
  const clock = new ReplayClock(systemClock);
  const attachments = new AttachmentStore(path.join(dataDir, ATTACHMENTS_DIR));
  const manager = new SessionManager({ store, bus, clock, queryFn: query, claude, lifecycle, settings: () => settings.get(), attachments });
  manager.recover();

  const hubctlPath = values.hubctl ?? null;
  let apiPort: number | null = null;
  let version: string | null = null;
  let exePath: string | null = null;
  const info = (): EngineInfo => ({
    protocolVersion: PROTOCOL_VERSION,
    engineVersion: ENGINE_VERSION,
    hostname: hostname(),
    platform: platform(),
    claudePath: exePath,
    claudeVersion: version,
    auth: claude.cachedAuth(),
    apiPort,
    features: [ENGINE_FEATURES.attachments],
  });
  const refreshAuth = async (): Promise<AuthState[]> => {
    claude.invalidate();
    exePath = await claude.executable();
    version = exePath ? await claudeVersion(exePath) : null;
    const states = await Promise.all(settings.get().profiles.map((profile) => claude.auth(profile)));
    bus.emit({ type: "engine.status", info: info() });
    return states;
  };

  const catalog = new CatalogService({
    queryFn: query,
    clock: systemClock,
    settings: () => settings.get(),
    executable: () => claude.executable(),
    childEnv: (profile) => claude.childEnv(profile, undefined),
    neutralDir: path.join(dataDir, "catalog-probe"),
  });
  const rpc = new RpcDispatcher({ manager, settings, info, refreshAuth, hubctlPath, catalog });
  const compat = new CompatLayer(manager, clock, () => settings.get(), usageReader(() => settings.get().allowNonSubscriptionAuth));
  // Before the API listens: claude -p runs from while the app was closed land first, and no live hook overtakes them.
  const spooled = await drainHookSpool(path.join(dataDir, HOOK_SPOOL_DIR), compat, clock, log);
  if (spooled.replayed > 0 || spooled.skipped > 0) log.info("hook spool replayed", { ...spooled });
  const token = randomBytes(32).toString("hex");
  const api = new LocalApi(token, rpc, compat);
  apiPort = await api.listen(values["api-port"] ? Number(values["api-port"]) : 0);
  await writeDiscovery(dataDir, apiPort, token);

  bus.on((event) => {
    writeLine({ t: "evt", event });
    const forPeers = peerEvent(event, settings.get().summaryOnlyForPeers);
    if (forPeers) writeLine({ t: "pevt", event: forPeers });
  });

  const sweep = () => {
    const removed = manager.applyRetention({ id: "retention" });
    if (removed > 0) log.info("retention sweep", { removed });
  };
  sweep();
  setInterval(sweep, RETENTION_SWEEP_MS).unref();

  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("line", (line) => void handleLine(line, rpc));
  lines.on("close", () => void shutdown(api, store, "stdin closed"));
  process.on("SIGTERM", () => void shutdown(api, store, "SIGTERM"));
  process.on("SIGINT", () => void shutdown(api, store, "SIGINT"));

  writeLine({ t: "ready", info: info() });
  log.info("engine ready", { apiPort, dataDir });
  void refreshAuth().catch((err: unknown) => log.warn("initial auth refresh failed", { err }));
  if (hubctlPath) void healAllHooks(settings.get().profiles, hubctlPath, (profile) => manager.audit({ id: "engine" }, "hooks.heal", null, null, `profile=${profile.id}`));
}

async function handleLine(line: string, rpc: RpcDispatcher): Promise<void> {
  if (!line.trim()) return;
  let id = "unknown";
  try {
    const envelope = RpcRequestEnvelope.parse(JSON.parse(line));
    id = envelope.id;
    const result = await rpc.dispatch(envelope.method, envelope.params, envelope.caller);
    writeLine({ t: "res", id, ok: true, result });
  } catch (err) {
    const engineError = err instanceof EngineError ? err : null;
    if (!engineError) log.error("rpc failed", { err, id });
    writeLine({ t: "res", id, ok: false, error: { code: engineError?.code ?? "INTERNAL", message: engineError?.message ?? "Internal error" } });
  }
}

let shuttingDown = false;
async function shutdown(api: LocalApi, store: Store, reason: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info("engine shutting down", { reason });
  await api.close();
  store.close();
  process.exit(0);
}

main().catch((err: unknown) => {
  log.error("engine failed to start", { err });
  process.exit(1);
});
