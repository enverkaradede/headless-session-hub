import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ReplayClock } from "../src/clock.ts";
import { CompatLayer } from "../src/hooks/compat.ts";
import { drainHookSpool, replayOrder } from "../src/hooks/spool.ts";
import { flush, makeHarness } from "./helpers.ts";

const SESSION_ID = "55555555-5555-4555-8555-555555555555";
const STARTED_AT = 1_765_000_000_000;
const STOPPED_AT = STARTED_AT + 90_000;
const silentLog = { info: () => {}, warn: () => {} };

/** Names like hubctl's: <unix nanos, 24 digits>-<pid>.json, so they sort by time. */
function spoolFile(dir: string, atMs: number, body: unknown, pid = 4242): void {
  const nanos = String(BigInt(atMs) * 1_000_000n).padStart(24, "0");
  writeFileSync(path.join(dir, `${nanos}-${pid}.json`), typeof body === "string" ? body : JSON.stringify(body));
}

function hook(event: string, atMs: number, extra: Record<string, unknown> = {}) {
  return {
    version: 1,
    occurredAt: atMs,
    envelope: { event, entrypoint: "sdk-cli", hubRun: null, hubEnv: null, payload: { session_id: SESSION_ID, transcript_path: "/tmp/t.jsonl", cwd: "/tmp", hook_event_name: event, ...extra } },
  };
}

function setup() {
  let replayClock: ReplayClock | null = null;
  const h = makeHarness([], { wrapClock: (clock) => (replayClock = new ReplayClock(clock)) });
  if (!replayClock) throw new Error("harness did not wrap the clock");
  const clock: ReplayClock = replayClock;
  h.clock.advance(STOPPED_AT + 3_600_000 - h.clock.now()); // the engine starts an hour after the run
  const compat = new CompatLayer(h.manager, clock, () => h.store.loadSettings());
  const dir = mkdtempSync(path.join(tmpdir(), "hub-spool-"));
  return { h, clock, compat, dir };
}

describe("replaying hook events kept while the engine was down", () => {
  it("records a claude -p run that happened entirely while the hub was closed, at the times it happened", async () => {
    const { h, clock, compat, dir } = setup();
    // Written out of order on purpose: replay follows the file names, which follow time.
    spoolFile(dir, STOPPED_AT, hook("Stop", STOPPED_AT, { last_assistant_message: "Bitti." }));
    spoolFile(dir, STARTED_AT, hook("SessionStart", STARTED_AT));

    const result = await drainHookSpool(dir, compat, clock, silentLog);

    expect(result).toEqual({ replayed: 2, skipped: 0 });
    const session = h.store.getSession(SESSION_ID);
    expect(session?.createdAt).toBe(STARTED_AT);
    expect(session?.status).toBe("idle");
    const answer = h.store.timeline(SESSION_ID, 0, 10).find((event) => event.kind === "assistant_text");
    expect(answer).toMatchObject({ text: "Bitti.", ts: STOPPED_AT });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("keeps the run's last activity when its token totals arrive after the replay", async () => {
    const { h, clock, dir } = setup();
    const usage = { inputTokens: 1200, outputTokens: 340, model: "claude-opus-5-5" };
    // Like the real reader, which reads the transcript from disk: the totals land after the replay window.
    const slowUsage = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return usage;
    };
    const compat = new CompatLayer(h.manager, clock, () => h.store.loadSettings(), slowUsage);
    const endedAt = STOPPED_AT + 5_000;
    spoolFile(dir, STARTED_AT, hook("SessionStart", STARTED_AT));
    spoolFile(dir, endedAt, hook("SessionEnd", endedAt, { reason: "other" }));

    await drainHookSpool(dir, compat, clock, silentLog);
    await flush();

    const session = h.store.getSession(SESSION_ID);
    expect(session?.inputTokens).toBe(1200);
    expect(session?.lastActivityAt).toBe(endedAt);
  });

  it("is back on the real time once the replay is over", async () => {
    const { h, clock, compat, dir } = setup();
    spoolFile(dir, STARTED_AT, hook("SessionStart", STARTED_AT));
    await drainHookSpool(dir, compat, clock, silentLog);
    expect(clock.now()).toBe(h.clock.now());
  });

  it("never replays a permission request, an unknown format or a broken file, and clears them all", async () => {
    const { h, clock, compat, dir } = setup();
    spoolFile(dir, STARTED_AT, hook("SessionStart", STARTED_AT));
    spoolFile(dir, STARTED_AT + 1, hook("PermissionRequest", STARTED_AT + 1, { tool_name: "Bash", tool_input: { command: "ls" } }));
    spoolFile(dir, STARTED_AT + 2, { ...hook("Stop", STARTED_AT + 2), version: 99 });
    spoolFile(dir, STARTED_AT + 3, "{ not json");

    const result = await drainHookSpool(dir, compat, clock, silentLog);

    expect(result).toEqual({ replayed: 1, skipped: 3 });
    expect(h.manager.requests(SESSION_ID)).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("does nothing when nothing was kept", async () => {
    const { clock, compat } = setup();
    expect(await drainHookSpool(path.join(tmpdir(), "hub-spool-missing-dir"), compat, clock, silentLog)).toEqual({ replayed: 0, skipped: 0 });
  });

  it("never stamps an event later than now, even if the machine's clock was ahead when it was kept", async () => {
    const { h, clock, compat, dir } = setup();
    const future = h.clock.now() + 86_400_000;
    spoolFile(dir, future, hook("SessionStart", future));
    await drainHookSpool(dir, compat, clock, silentLog);
    expect(h.store.getSession(SESSION_ID)?.createdAt).toBe(h.clock.now());
  });
});

describe("replayOrder", () => {
  it("orders kept events by the time in their names, whatever order the directory lists them in", () => {
    const names = ["000001765000000000000001-9.json", "000001764999999999999999-3.json", "000001765000000000000000-7.json.tmp", "000001765000000000000000-1.json"];
    expect(replayOrder(names)).toEqual(["000001764999999999999999-3.json", "000001765000000000000000-1.json", "000001765000000000000001-9.json"]);
  });
});
