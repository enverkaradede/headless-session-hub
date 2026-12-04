import type { EngineEvent } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { CompatLayer } from "../src/hooks/compat.ts";
import { callerMayInvoke } from "../src/rpc.ts";
import { ACTOR, makeHarness, msg, waitFor } from "./helpers.ts";

const idleScript = async function* (ctx: { nextUserText(): Promise<string | null> }) {
  await ctx.nextUserText();
  yield msg.init();
  yield msg.result("ok");
  await ctx.nextUserText();
};

describe("deleting a session", () => {
  it("refuses while the hub's own process runs, then removes the session, its timeline and requests once stopped", async () => {
    const h = makeHarness([idleScript]);
    const removed: string[] = [];
    h.bus.on((event: EngineEvent) => void (event.type === "session.removed" && removed.push(event.sessionId)));
    const session = await h.manager.start({ cwd: h.workDir, prompt: "go" }, ACTOR);
    await waitFor(() => h.manager.get(session.id).status === "done" && h.manager.get(session.id).live);
    expect(() => h.manager.delete(session.id, ACTOR)).toThrow(expect.objectContaining({ code: "CONFLICT" }));

    await h.manager.stop(session.id, ACTOR);
    await waitFor(() => !h.manager.get(session.id).live);
    expect(h.manager.delete(session.id, ACTOR)).toEqual({ sessionId: session.id });
    expect(h.store.getSession(session.id)).toBeNull();
    expect(h.store.timeline(session.id, 0, 100)).toEqual([]);
    expect(removed).toEqual([session.id]);
    expect(h.store.auditList(5).some((entry) => entry.action === "session.delete")).toBe(true);
    expect(() => h.manager.get(session.id)).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));
  });

  it("releases a claude -p run that is waiting on a permission card instead of leaving it hanging", async () => {
    const h = makeHarness([]);
    const sessionId = "33333333-3333-4333-8333-333333333333";
    const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
    const payload = { session_id: sessionId, transcript_path: "/tmp/t.jsonl", cwd: h.workDir };
    const signal = new AbortController().signal;
    await compat.handle({ event: "SessionStart", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "SessionStart" } }, signal);
    const decision = compat.handle(
      { event: "PermissionRequest", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "ls" } } },
      signal,
    );
    await waitFor(() => h.manager.requests(sessionId).some((request) => request.state === "open"));

    h.manager.delete(sessionId, ACTOR);
    await expect(decision).resolves.toBeDefined();
    expect(h.store.getSession(sessionId)).toBeNull();
  });

  it("is a session-control action: operators and local automation may delete, read-only devices may not", () => {
    const peer = (access: "read_only" | "operator") => ({ kind: "peer" as const, deviceId: "d-0123456789", deviceName: "x", access });
    expect(callerMayInvoke(peer("read_only"), "sessions.delete")).toBe(false);
    expect(callerMayInvoke(peer("operator"), "sessions.delete")).toBe(true);
    expect(callerMayInvoke({ kind: "api" }, "sessions.delete")).toBe(true);
  });
});
