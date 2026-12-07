import { TimelineParams } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { CompatLayer } from "../src/hooks/compat.ts";
import { makeHarness } from "./helpers.ts";

const SESSION_ID = "44444444-4444-4444-8444-444444444444";
const EVENT_COUNT = 25;

async function sessionWithEvents() {
  const h = makeHarness([]);
  const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
  const payload = { session_id: SESSION_ID, transcript_path: "/tmp/t.jsonl", cwd: h.workDir, hook_event_name: "SessionStart" };
  await compat.handle({ event: "SessionStart", entrypoint: "sdk-cli", hubRun: null, payload }, new AbortController().signal);
  for (let index = 1; index <= EVENT_COUNT; index++) h.manager.appendTimeline(SESSION_ID, "assistant_text", `message ${index}`);
  const texts = h.store.timeline(SESSION_ID, 0, 1000).map((event) => event.text);
  return { h, all: h.store.timeline(SESSION_ID, 0, 1000), texts };
}

describe("timeline pages", () => {
  it("returns the newest events, oldest first, when asked for the page before the end", async () => {
    const { h, all } = await sessionWithEvents();
    const page = h.manager.timeline(SESSION_ID, TimelineParams.parse({ sessionId: SESSION_ID, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 10 }));
    expect(page.map((event) => event.seq)).toEqual(all.slice(-10).map((event) => event.seq));
  });

  it("returns the page right before a given event, so older history can be prepended", async () => {
    const { h, all } = await sessionWithEvents();
    const newest = h.manager.timeline(SESSION_ID, TimelineParams.parse({ sessionId: SESSION_ID, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 10 }));
    const older = h.manager.timeline(SESSION_ID, TimelineParams.parse({ sessionId: SESSION_ID, beforeSeq: newest[0]!.seq, limit: 10 }));
    expect([...older, ...newest].map((event) => event.seq)).toEqual(all.slice(-20).map((event) => event.seq));
  });

  it("still pages forward from afterSeq when no beforeSeq is given", async () => {
    const { h, all } = await sessionWithEvents();
    const page = h.manager.timeline(SESSION_ID, TimelineParams.parse({ sessionId: SESSION_ID, afterSeq: all[2]!.seq, limit: 5 }));
    expect(page.map((event) => event.seq)).toEqual(all.slice(3, 8).map((event) => event.seq));
  });
});
