import { existsSync } from "node:fs";
import path from "node:path";
import type { HookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import type { AttachmentInput, Caller, SessionSummary, UserMessageData } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { checkAttachments } from "../src/attachments.ts";
import { CatalogService } from "../src/catalog.ts";
import { CompatLayer } from "../src/hooks/compat.ts";
import { RpcDispatcher } from "../src/rpc.ts";
import { SettingsService } from "../src/settings.ts";
import { ACTOR, hookInput, makeHarness, msg, waitFor } from "./helpers.ts";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake image body")]);
const PDF = Buffer.from("%PDF-1.7\nfake pdf body");
const png = (name = "screen.png"): AttachmentInput => ({ name, mediaType: "image/png", data: PNG.toString("base64") });
const pdf: AttachmentInput = { name: "spec.pdf", mediaType: "application/pdf", data: PDF.toString("base64") };
const text: AttachmentInput = { name: "error.log", mediaType: "text/plain", data: Buffer.from("TypeError: x is undefined").toString("base64") };

/** Records every user message the process receives, as the content the SDK would send. */
function recordingScript(received: unknown[]) {
  return async function* (ctx: { nextUserText(): Promise<string | null> }) {
    for (;;) {
      const next = await ctx.nextUserText();
      if (next === null) return;
      received.push(next.startsWith("[") ? JSON.parse(next) : next);
      yield msg.init();
      yield msg.result("ok");
    }
  };
}

describe("checking attachments", () => {
  it("accepts screenshots, PDFs and text files whose bytes match their type", () => {
    expect(checkAttachments([png(), pdf, text]).map((checked) => checked.bytes.length)).toEqual([PNG.length, PDF.length, 25]);
  });

  it("refuses a file whose bytes are not its declared type, invalid base64, an empty file and binary text", () => {
    expect(() => checkAttachments([{ ...pdf, mediaType: "image/png" }])).toThrow(/not image\/png/);
    expect(() => checkAttachments([{ ...png(), data: "not base64!" }])).toThrow(/base64/);
    expect(() => checkAttachments([{ ...png(), data: "" }])).toThrow();
    expect(() => checkAttachments([{ ...text, data: Buffer.from([0x61, 0x00, 0x62]).toString("base64") }])).toThrow(/not text\/plain/);
  });

  it("refuses an image over the model's 5 MB limit", () => {
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    expect(() => checkAttachments([{ ...png(), data: big.toString("base64") }])).toThrow(/larger than 5 MB/);
  });
});

describe("messages with attachments", () => {
  it("gives a running session the text and the files as content blocks, and lists them in the timeline", async () => {
    const received: unknown[] = [];
    const h = makeHarness([recordingScript(received)]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "start" }, ACTOR);
    await waitFor(() => received.length === 1 && h.manager.get(session.id).status === "done");

    await h.manager.message(session.id, "Why does this page fail?", ACTOR, [png(), pdf, text]);
    await waitFor(() => received.length === 2);
    expect(received[1]).toEqual([
      { type: "text", text: "Why does this page fail?" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } },
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: PDF.toString("base64") }, title: "spec.pdf" },
      { type: "text", text: "Attached file error.log:\n\nTypeError: x is undefined" },
    ]);

    const event = h.store.timeline(session.id, 0, 100).filter((entry) => entry.kind === "user_message").at(-1);
    const refs = (event?.data as UserMessageData).attachments;
    expect(refs.map((ref) => [ref.name, ref.mediaType, ref.size])).toEqual([["screen.png", "image/png", PNG.length], ["spec.pdf", "application/pdf", PDF.length], ["error.log", "text/plain", 25]]);
    const first = refs[0];
    if (!first) throw new Error("expected a stored attachment");
    expect((await h.manager.attachment(session.id, first.id)).data).toBe(PNG.toString("base64"));
    await h.manager.stop(session.id, ACTOR);
  });

  it("sends a screenshot alone, without text", async () => {
    const received: unknown[] = [];
    const h = makeHarness([recordingScript(received)]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "start" }, ACTOR);
    await waitFor(() => received.length === 1 && h.manager.get(session.id).status === "done");
    await h.manager.message(session.id, "", ACTOR, [png()]);
    await waitFor(() => received.length === 2);
    expect(received[1]).toEqual([{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } }]);
    await h.manager.stop(session.id, ACTOR);
  });

  it("starts a session with attachments, and refuses a bad file before any session exists", async () => {
    const received: unknown[] = [];
    const h = makeHarness([recordingScript(received)]);
    await expect(h.manager.start({ cwd: h.workDir, prompt: "look", attachments: [{ ...pdf, mediaType: "image/png" }] }, ACTOR)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.manager.list({ limit: 10 })).toEqual([]);

    const session = await h.manager.start({ cwd: h.workDir, prompt: "look", attachments: [png()] }, ACTOR);
    await waitFor(() => received.length === 1);
    expect(received[0]).toMatchObject([{ type: "text", text: "look" }, { type: "image" }]);
    await h.manager.stop(session.id, ACTOR);
  });

  it("keeps the files of a message queued behind a running claude -p run and sends them on resume", async () => {
    const received: unknown[] = [];
    const h = makeHarness([recordingScript(received)]);
    const sessionId = "77777777-7777-4777-8777-777777777777";
    const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
    const payload = { session_id: sessionId, transcript_path: "/tmp/t.jsonl", cwd: h.workDir };
    await compat.handle({ event: "SessionStart", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "SessionStart" } }, new AbortController().signal);

    const queued: SessionSummary = await h.manager.message(sessionId, "and this one", ACTOR, [png("second.png")]);
    expect(queued.queuedMessages).toEqual(["and this one"]);
    expect(queued).not.toHaveProperty("queuedAttachments");

    await h.manager.sendQueued(sessionId, ACTOR);
    await waitFor(() => received.length === 1);
    expect(received[0]).toMatchObject([{ type: "text", text: "and this one" }, { type: "image" }]);
    expect(h.manager.get(sessionId).queuedMessages).toEqual([]);
    await h.manager.stop(sessionId, ACTOR);
  });

  it("answers an open question card with a screenshot alone, and the screenshot follows instead of the session hanging", async () => {
    const outputs: HookJSONOutput[] = [];
    const after: (string | null)[] = [];
    const h = makeHarness([
      async function* (ctx) {
        await ctx.nextUserText();
        yield msg.init();
        outputs.push(await ctx.askHook()(hookInput("tu-ask"), "tu-ask", { signal: new AbortController().signal }));
        yield msg.result("ok");
        after.push(await ctx.nextUserText());
      },
    ], { settings: { warmIdleMinutes: 0 } });
    const session = await h.manager.start({ cwd: h.workDir, prompt: "ask me" }, ACTOR);
    await waitFor(() => h.manager.get(session.id).status === "waiting_input");

    await h.manager.message(session.id, "", ACTOR, [png()]);
    await waitFor(() => outputs.length === 1 && after.length === 1);
    expect(outputs[0]).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("See the files I attached next.") } });
    expect(h.store.requestsForSession(session.id)[0]?.state).toBe("cancelled");
    expect(JSON.parse(after[0] ?? "null")).toMatchObject([{ type: "text", text: "Attached to my answer above:" }, { type: "image" }]);
  });

  it("keeps both of two messages queued at the same time behind a running claude -p run", async () => {
    const h = makeHarness([]);
    const sessionId = "88888888-8888-4888-8888-888888888888";
    const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
    const payload = { session_id: sessionId, transcript_path: "/tmp/t.jsonl", cwd: h.workDir };
    await compat.handle({ event: "SessionStart", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "SessionStart" } }, new AbortController().signal);
    await Promise.all([h.manager.message(sessionId, "with a screenshot", ACTOR, [png()]), h.manager.message(sessionId, "plain text", ACTOR)]);
    expect([...h.manager.get(sessionId).queuedMessages].sort()).toEqual(["plain text", "with a screenshot"]);
    expect(h.store.getSession(sessionId)?.queuedAttachments.map((files) => files.length).sort()).toEqual([0, 1]);
  });

  it("refuses to queue more files than one resume can send", async () => {
    const h = makeHarness([]);
    const sessionId = "99999999-9999-4999-8999-999999999999";
    const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
    const payload = { session_id: sessionId, transcript_path: "/tmp/t.jsonl", cwd: h.workDir };
    await compat.handle({ event: "SessionStart", entrypoint: "sdk-cli", hubRun: null, payload: { ...payload, hook_event_name: "SessionStart" } }, new AbortController().signal);
    const bigPdf = { ...pdf, data: Buffer.concat([PDF, Buffer.alloc(12 * 1024 * 1024)]).toString("base64") };
    await h.manager.message(sessionId, "first", ACTOR, [bigPdf]);
    await expect(h.manager.message(sessionId, "second", ACTOR, [bigPdf])).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.manager.get(sessionId).queuedMessages).toEqual(["first"]);
  });

  it("deletes a session's files with the session", async () => {
    const h = makeHarness([recordingScript([])]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "look", attachments: [png()] }, ACTOR);
    const dir = path.join(h.workDir, ".hub-attachments", session.id);
    expect(existsSync(dir)).toBe(true);
    await h.manager.stop(session.id, ACTOR);
    await waitFor(() => !h.manager.get(session.id).live);
    h.manager.delete(session.id, ACTOR);
    await waitFor(() => !existsSync(dir));
  });
});

describe("attachments on paired devices", () => {
  function harness(summaryOnly: boolean) {
    const h = makeHarness([recordingScript([])]);
    const settings = new SettingsService(h.store);
    settings.update({ summaryOnlyForPeers: summaryOnly });
    const rpc = new RpcDispatcher({
      manager: h.manager,
      settings,
      info: () => ({ protocolVersion: 1, engineVersion: "t", hostname: "h", platform: "darwin", claudePath: null, claudeVersion: null, auth: [], apiPort: null }),
      refreshAuth: async () => [],
      hubctlPath: null,
      catalog: new CatalogService({ queryFn: h.fake.queryFn, clock: h.clock, settings: () => settings.get(), executable: async () => "/usr/local/bin/claude", childEnv: () => ({}), neutralDir: h.workDir }),
    });
    return { ...h, rpc };
  }
  const reader: Caller = { kind: "peer", deviceId: "device-0123456789abcdef", deviceName: "qa-laptop", access: "read_only" };

  it("serves the file's bytes unmasked to a device that may read content, even when they look like a key", async () => {
    const h = harness(false);
    // Signature plus one byte keeps the base64 aligned, so the payload's text appears verbatim in it.
    const keyLike = Buffer.concat([PNG.subarray(0, 8), Buffer.from([0]), Buffer.from("/AKIAABCDEFGHIJKLMNOP/AA", "base64")]);
    // "/" is not a word character, so a key pattern bounded by \b matches inside the base64.
    expect(keyLike.toString("base64")).toContain("/AKIAABCDEFGHIJKLMNOP/");
    const session = await h.manager.start({ cwd: h.workDir, prompt: "look", attachments: [{ ...png(), data: keyLike.toString("base64") }] }, ACTOR);
    const ref = (h.store.timeline(session.id, 0, 10).find((event) => event.kind === "user_message")?.data as UserMessageData).attachments[0];
    const served = (await h.rpc.dispatch("sessions.attachment", { sessionId: session.id, attachmentId: ref?.id }, reader)) as { data: string };
    expect(served.data).toBe(keyLike.toString("base64"));
    await h.manager.stop(session.id, ACTOR);
  });

  it("masks a token in a text file like the timeline does", async () => {
    const h = harness(false);
    const token = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
    const env = { name: ".env", mediaType: "text/plain" as const, data: Buffer.from(`GITHUB_TOKEN=${token}\nBASE_URL=https://dev.example.test`).toString("base64") };
    const session = await h.manager.start({ cwd: h.workDir, prompt: "look", attachments: [env] }, ACTOR);
    const ref = (h.store.timeline(session.id, 0, 10).find((event) => event.kind === "user_message")?.data as UserMessageData).attachments[0];
    const served = (await h.rpc.dispatch("sessions.attachment", { sessionId: session.id, attachmentId: ref?.id }, reader)) as { data: string };
    const text = Buffer.from(served.data, "base64").toString("utf8");
    expect(text).not.toContain(token);
    expect(text).toContain("BASE_URL=https://dev.example.test");
    await h.manager.stop(session.id, ACTOR);
  });

  it("serves no files in summary-only mode", async () => {
    const h = harness(true);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "look", attachments: [png()] }, ACTOR);
    const ref = (h.store.timeline(session.id, 0, 10).find((event) => event.kind === "user_message")?.data as UserMessageData).attachments[0];
    await expect(h.rpc.dispatch("sessions.attachment", { sessionId: session.id, attachmentId: ref?.id }, reader)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await h.manager.stop(session.id, ACTOR);
  });
});
