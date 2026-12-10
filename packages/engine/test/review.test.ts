import type { EngineEvent } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { CompatLayer } from "../src/hooks/compat.ts";
import { callerMayInvoke } from "../src/rpc.ts";
import { ACTOR, makeHarness, msg, waitFor } from "./helpers.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const RUN = "66666666-6666-4666-8666-666666666661";

/** The hooks of one claude -p turn: it starts, and ends with `last` as its final message. */
function observed(h: ReturnType<typeof makeHarness>) {
  const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
  const payload = { session_id: RUN, transcript_path: "/tmp/t.jsonl", cwd: h.workDir };
  const send = (event: "SessionStart" | "Stop" | "SessionEnd", extra: Record<string, unknown> = {}) =>
    compat.handle({ event, entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: event, ...extra } }, new AbortController().signal);
  return {
    turn: async (last: string) => {
      await send("SessionStart");
      await send("Stop", { last_assistant_message: last });
    },
    end: () => send("SessionEnd", { reason: "other" }),
  };
}

const twoTurns = async function* (ctx: { nextUserText(): Promise<string | null> }) {
  await ctx.nextUserText();
  yield msg.init();
  yield msg.result("RESULT: blocked | BE not deployed");
  await ctx.nextUserText();
  yield msg.result("RESULT: pass");
  await ctx.nextUserText();
};

describe("review after a turn (Tamamlandı)", () => {
  it("asks for review when a claude -p turn ends, and keeps asking after the process exits", async () => {
    const h = makeHarness([]);
    const run = observed(h);
    await run.turn("RESULT: blocked | BE #31380 is not on next yet.");
    expect(h.manager.get(RUN)).toMatchObject({ status: "idle", needsReview: true });
    await run.end();
    expect(h.manager.get(RUN)).toMatchObject({ status: "done", needsReview: true });
  });

  it("asks for review when a turn ends on a question, and marking it done keeps the question open", async () => {
    const h = makeHarness([]);
    await observed(h).turn("Should I rerun it once BE is deployed?");
    expect(h.manager.get(RUN)).toMatchObject({ status: "waiting_input", needsReview: true });
    h.manager.acknowledge(RUN, ACTOR);
    expect(h.manager.get(RUN)).toMatchObject({ status: "waiting_input", awaitingReply: true, needsReview: false });
  });

  it("clears on Tamamlandı without moving the session up the list, audits it once, and asks again after the next turn", async () => {
    const h = makeHarness([]);
    const events: EngineEvent[] = [];
    h.bus.on((event: EngineEvent) => void events.push(event));
    const run = observed(h);
    await run.turn("done");
    const activity = h.manager.get(RUN).lastActivityAt;
    h.clock.advance(60_000);
    events.length = 0;

    expect(h.manager.acknowledge(RUN, ACTOR)).toMatchObject({ needsReview: false, lastActivityAt: activity });
    expect(events.some((event) => event.type === "session.upsert" && !event.session.needsReview)).toBe(true);
    h.manager.acknowledge(RUN, ACTOR);
    expect(h.store.auditList(10).filter((entry) => entry.action === "session.acknowledge")).toHaveLength(1);

    await run.turn("done again");
    expect(h.manager.get(RUN).needsReview).toBe(true);
  });

  it("asks for review after each turn of a session the hub runs, and a reply counts as seen", async () => {
    const h = makeHarness([twoTurns]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "test it" }, ACTOR);
    await waitFor(() => h.manager.get(session.id).status === "done");
    expect(h.manager.get(session.id).needsReview).toBe(true);
    await h.manager.message(session.id, "BE is deployed, rerun", ACTOR);
    expect(h.manager.get(session.id).needsReview).toBe(false);
    await waitFor(() => h.manager.get(session.id).status === "done" && h.manager.get(session.id).needsReview);
    await h.manager.stop(session.id, ACTOR);
  });

  it("does not ask for review of a stop the owner asked for", async () => {
    const h = makeHarness([twoTurns]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "test it" }, ACTOR);
    await waitFor(() => h.manager.get(session.id).status === "done");
    h.manager.acknowledge(session.id, ACTOR);
    await h.manager.message(session.id, "one more", ACTOR);
    await h.manager.stop(session.id, ACTOR);
    expect(h.manager.get(session.id)).toMatchObject({ endReason: "stopped_by_user", needsReview: false });
  });

  it("keeps the review when a message is refused", async () => {
    const h = makeHarness([]);
    const run = observed(h);
    await run.turn("RESULT: blocked | BE not on next");
    await run.end();
    h.setSettings({ allowedDirectories: [] });
    await expect(h.manager.message(RUN, "rerun it", ACTOR)).rejects.toThrow();
    expect(h.manager.get(RUN).needsReview).toBe(true);
  });

  it("counts a message that waits in the queue of a running claude -p turn as seen", async () => {
    const h = makeHarness([]);
    const run = observed(h);
    await run.turn("Should I rerun it?");
    expect(h.manager.get(RUN).needsReview).toBe(true);
    await h.manager.message(RUN, "yes", ACTOR);
    expect(h.manager.get(RUN).needsReview).toBe(false);
  });

  it("clears a pending question when the owner stops the session", async () => {
    const h = makeHarness([]);
    await observed(h).turn("Should I rerun it once BE is deployed?");
    expect(h.manager.get(RUN)).toMatchObject({ status: "waiting_input", needsReview: true });
    await h.manager.stop(RUN, ACTOR);
    expect(h.manager.get(RUN)).toMatchObject({ endReason: "stopped_by_user", needsReview: false });
  });

  it("asks for review of a session an engine restart cut off", async () => {
    const forever = async function* (ctx: { nextUserText(): Promise<string | null> }) {
      await ctx.nextUserText();
      yield msg.init();
      await ctx.nextUserText();
    };
    const h = makeHarness([forever]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "long run" }, ACTOR);
    await waitFor(() => h.manager.get(session.id).status === "running");
    h.manager.recover();
    expect(h.store.getSession(session.id)).toMatchObject({ status: "error", endReason: "engine_restart", needsReview: true });
    await h.manager.stop(session.id, ACTOR);
  });

  it("never lets retention delete a session nobody has reviewed", async () => {
    const h = makeHarness([]);
    const run = observed(h);
    await run.turn("done");
    await run.end();
    h.clock.advance(30 * DAY_MS);
    h.setSettings({ sessionRetentionDays: 7 });
    expect(h.manager.applyRetention(ACTOR)).toBe(0);
    h.manager.acknowledge(RUN, ACTOR);
    expect(h.manager.applyRetention(ACTOR)).toBe(1);
  });

  it("lets operators mark a session done, but not read-only devices", () => {
    const peer = (access: "read_only" | "operator" | "full") => ({ kind: "peer" as const, deviceId: "d-0123456789", deviceName: "x", access });
    expect(callerMayInvoke({ kind: "api" }, "sessions.acknowledge")).toBe(true);
    expect(callerMayInvoke(peer("operator"), "sessions.acknowledge")).toBe(true);
    expect(callerMayInvoke(peer("read_only"), "sessions.acknowledge")).toBe(false);
  });
});
