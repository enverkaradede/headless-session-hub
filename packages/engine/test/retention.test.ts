import type { EngineEvent } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { CompatLayer } from "../src/hooks/compat.ts";
import { callerMayInvoke } from "../src/rpc.ts";
import { ACTOR, makeHarness, msg, waitFor } from "./helpers.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

const idleScript = async function* (ctx: { nextUserText(): Promise<string | null> }) {
  await ctx.nextUserText();
  yield msg.init();
  yield msg.result("ok");
  await ctx.nextUserText();
};

/** A claude -p run seen through its hooks, ended (done) or left asking (waiting_input). */
async function observedRun(h: ReturnType<typeof makeHarness>, sessionId: string, ending: "done" | "question") {
  const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
  const payload = { session_id: sessionId, transcript_path: "/tmp/t.jsonl", cwd: h.workDir };
  const signal = new AbortController().signal;
  await compat.handle({ event: "SessionStart", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "SessionStart" } }, signal);
  const last = ending === "question" ? "Which environment should I use?" : "All tests passed.";
  await compat.handle({ event: "Stop", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "Stop", last_assistant_message: last } }, signal);
  await compat.handle({ event: "SessionEnd", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "SessionEnd", reason: "other" } }, signal);
}

describe("session retention", () => {
  const OLD = "44444444-4444-4444-8444-444444444441";
  const ASKING = "44444444-4444-4444-8444-444444444442";
  const RECENT = "44444444-4444-4444-8444-444444444443";

  it("keeps every session while retention is forever (the default)", async () => {
    const h = makeHarness([]);
    await observedRun(h, OLD, "done");
    h.clock.advance(400 * DAY_MS);
    expect(h.store.loadSettings().sessionRetentionDays).toBeNull();
    expect(h.manager.applyRetention(ACTOR)).toBe(0);
    expect(h.store.getSession(OLD)).not.toBeNull();
  });

  it("deletes sessions quiet for longer than the retention with their timeline, but never one waiting for the owner", async () => {
    const h = makeHarness([]);
    const removed: string[] = [];
    h.bus.on((event: EngineEvent) => void (event.type === "session.removed" && removed.push(event.sessionId)));
    await observedRun(h, OLD, "done");
    await observedRun(h, ASKING, "question");
    h.clock.advance(8 * DAY_MS);
    await observedRun(h, RECENT, "done");
    expect(h.manager.get(ASKING).status).toBe("waiting_input");
    // Marked done by the owner; an unreviewed run is kept (see the review tests).
    h.manager.acknowledge(OLD, ACTOR);
    h.manager.acknowledge(ASKING, ACTOR);

    h.setSettings({ sessionRetentionDays: 7 });
    expect(h.manager.expiredCount(7)).toEqual({ count: 1 });
    expect(h.manager.applyRetention(ACTOR)).toBe(1);

    expect(removed).toEqual([OLD]);
    expect(h.store.getSession(OLD)).toBeNull();
    expect(h.store.timeline(OLD, 0, 100)).toEqual([]);
    expect(h.store.getSession(ASKING)).not.toBeNull();
    expect(h.store.getSession(RECENT)).not.toBeNull();
    expect(h.store.auditList(5).find((entry) => entry.action === "session.expire")?.detail).toBe("days=7 sessions=1");
    expect(h.manager.applyRetention(ACTOR)).toBe(0);
  });

  it("keeps a claude -p run that is still running, even after a silent step longer than the retention", async () => {
    const h = makeHarness([]);
    const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
    const payload = { session_id: OLD, transcript_path: "/tmp/t.jsonl", cwd: h.workDir };
    await compat.handle({ event: "SessionStart", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "SessionStart" } }, new AbortController().signal);
    expect(h.manager.get(OLD).status).toBe("running");
    h.clock.advance(3 * DAY_MS);
    h.setSettings({ sessionRetentionDays: 1 });
    expect(h.manager.applyRetention(ACTOR)).toBe(0);
  });

  it("never deletes a session the hub is still running, however old its last activity", async () => {
    const h = makeHarness([idleScript]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "go" }, ACTOR);
    await waitFor(() => h.manager.get(session.id).status === "done" && h.manager.get(session.id).live);
    h.clock.advance(30 * DAY_MS);
    h.setSettings({ sessionRetentionDays: 1 });
    expect(h.manager.applyRetention(ACTOR)).toBe(0);
    expect(h.store.getSession(session.id)).not.toBeNull();
    await h.manager.stop(session.id, ACTOR);
  });

  it("lets the local UI and full-access devices preview the count, but not read-only ones", () => {
    const peer = (access: "read_only" | "operator" | "full") => ({ kind: "peer" as const, deviceId: "d-0123456789", deviceName: "x", access });
    expect(callerMayInvoke({ kind: "local" }, "sessions.expiredCount")).toBe(true);
    expect(callerMayInvoke(peer("full"), "sessions.expiredCount")).toBe(true);
    expect(callerMayInvoke(peer("read_only"), "sessions.expiredCount")).toBe(false);
  });
});

describe("session list pages", () => {
  it("returns the sessions active before a time, newest first, so a long history can be paged", async () => {
    const h = makeHarness([]);
    const ids = ["55555555-5555-4555-8555-555555555551", "55555555-5555-4555-8555-555555555552", "55555555-5555-4555-8555-555555555553"];
    for (const id of ids) {
      await observedRun(h, id, "done");
      h.clock.advance(DAY_MS);
    }
    const first = h.manager.list({ limit: 2 });
    expect(first.map((session) => session.id)).toEqual([ids[2], ids[1]]);
    const last = first.at(-1);
    if (!last) throw new Error("expected a first page");
    const next = h.manager.list({ limit: 2, before: { lastActivityAt: last.lastActivityAt, id: last.id } });
    expect(next.map((session) => session.id)).toEqual([ids[0]]);
  });

  it("loses no session at a page boundary inside one millisecond", async () => {
    const h = makeHarness([]);
    const ids = ["55555555-5555-4555-8555-55555555555a", "55555555-5555-4555-8555-55555555555b", "55555555-5555-4555-8555-55555555555c"];
    for (const id of ids) await observedRun(h, id, "done");
    const seen: string[] = [];
    let before: { lastActivityAt: number; id: string } | undefined;
    for (let page = 0; page < 3; page++) {
      const rows = h.manager.list({ limit: 1, before });
      const row = rows[0];
      if (!row) break;
      seen.push(row.id);
      before = { lastActivityAt: row.lastActivityAt, id: row.id };
    }
    expect(new Set(seen)).toEqual(new Set(ids));
  });
});
