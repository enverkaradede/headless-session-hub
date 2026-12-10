import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Caller, Project, ResolvedEnvironment } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { CatalogService } from "../src/catalog.ts";
import { inferEnvironment } from "../src/environments.ts";
import { CompatLayer, type HookEnvelope } from "../src/hooks/compat.ts";
import { RpcDispatcher, callerMayInvoke } from "../src/rpc.ts";
import { SettingsService } from "../src/settings.ts";
import { ACTOR, makeHarness, msg } from "./helpers.ts";

const NEXT_URL = "https://next.qa.example.test/app";
const PASSWORD = "s3cret-qa-password";

function qaProject(directory: string): Project {
  const environment = (name: string, url: string) => ({
    id: randomUUID(),
    name,
    variables: [
      { name: "BASE_URL", value: url, secret: false },
      // Shared by both: never evidence for either.
      { name: "QA_USER", value: "qa-robot@example.test", secret: false },
      { name: "QA_PASSWORD", value: PASSWORD, secret: true },
    ],
  });
  return {
    id: randomUUID(),
    name: path.basename(directory),
    directory,
    environments: [
      { ...environment("dev", "https://dev.qa.example.test/app"), workItemStates: ["Resolved"] },
      { ...environment("next", NEXT_URL), workItemStates: ["Next Merged"] },
    ],
  };
}

describe("guessing the environment from a prompt", () => {
  const dir = "/work/shop";
  const projects = [qaProject(dir)];

  it("recognises a value only one environment has, its URL or just the URL's host", () => {
    expect(inferEnvironment(projects, dir, `Run the checkout tests against ${NEXT_URL}/cart`, "darwin")).toBe("next");
    expect(inferEnvironment(projects, `${dir}/e2e`, "Smoke test next.qa.example.test please", "darwin")).toBe("next");
  });

  it("recognises an environment named as an environment: beside an environment word, with a suffix, or quoted", () => {
    expect(inferEnvironment(projects, dir, "Ödeme testlerini next ortamında koş", "darwin")).toBe("next");
    expect(inferEnvironment(projects, dir, "DEV'de login akışını dene", "darwin")).toBe("dev");
    expect(inferEnvironment(projects, dir, "Run the smoke suite in the next environment", "darwin")).toBe("next");
    expect(inferEnvironment(projects, dir, "Target environment: dev", "darwin")).toBe("dev");
    expect(inferEnvironment(projects, dir, "Use env=next for this run", "darwin")).toBe("next");
    expect(inferEnvironment(projects, dir, "Run it against `next`", "darwin")).toBe("next");
  });

  it("does not take an environment name used as an ordinary word", () => {
    expect(inferEnvironment(projects, dir, "Do the next step and open the next page", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, "Open the dev tools and check the console", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, "Compare dev with next", "darwin")).toBeNull();
  });

  it("does not guess from a name inside another word, a shared value, or two environments at once", () => {
    expect(inferEnvironment(projects, dir, "Upgrade nextjs", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, "Deploy to prenext", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, "Check the device list", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, "Fix the next-gen header", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, "Log in as qa-robot@example.test", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, `Compare ${NEXT_URL} with https://dev.qa.example.test/app`, "darwin")).toBeNull();
  });

  it("takes the environment from a work item state written as a state, in English or Turkish", () => {
    expect(inferEnvironment(projects, dir, "Test #31732. State: Next Merged. Check the login page.", "darwin")).toBe("next");
    expect(inferEnvironment(projects, dir, "İş maddesinin durumu Resolved, ödeme akışını test et", "darwin")).toBe("dev");
    expect(inferEnvironment(projects, dir, 'Work item status "next merged"', "darwin")).toBe("next");
  });

  it("does not take a state word that is not written as a state", () => {
    expect(inferEnvironment(projects, dir, "The bug was resolved last week; verify the fix", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, "State: Closed", "darwin")).toBeNull();
  });

  it("lets a state decide over a name that points elsewhere", () => {
    expect(inferEnvironment(projects, dir, "State: Next Merged (it was on the dev environment before)", "darwin")).toBe("next");
  });

  it("lets a value decide over a name that points elsewhere", () => {
    expect(inferEnvironment(projects, dir, `Like in the dev environment, but run it on ${NEXT_URL}`, "darwin")).toBe("next");
  });

  it("guesses nothing outside a project or for an empty prompt", () => {
    expect(inferEnvironment(projects, "/work/other", "run it in the next environment", "darwin")).toBeNull();
    expect(inferEnvironment(projects, dir, "  ", "darwin")).toBeNull();
  });
});

describe("prompts of claude -p runs", () => {
  const sessionId = "66666666-6666-4666-8666-666666666666";

  /** A resume by the hub: answers the owner's message once. */
  const resumeScript = async function* (ctx: { nextUserText(): Promise<string | null> }) {
    await ctx.nextUserText();
    yield msg.init();
    yield msg.result("ok");
  };

  function observed(scripts = [resumeScript]) {
    const h = makeHarness(scripts);
    const projects = [qaProject(h.workDir)];
    h.setSettings({ projects });
    const compat = new CompatLayer(h.manager, h.clock, () => ({ ...h.store.loadSettings(), projects }));
    const send = (event: HookEnvelope["event"], extra: Record<string, unknown> = {}, hubEnv?: string) =>
      compat.handle(
        { event, entrypoint: "sdk-cli", hubRun: null, ...(hubEnv ? { hubEnv } : {}), payload: { session_id: sessionId, transcript_path: "/tmp/t.jsonl", cwd: h.workDir, hook_event_name: event, ...extra } },
        new AbortController().signal,
      );
    return { h, send };
  }

  it("shows the prompt in the timeline and files an undeclared run under the environment it names", async () => {
    const { h, send } = observed();
    await send("SessionStart");
    expect(h.manager.get(sessionId).environment).toBeNull();
    await send("UserPromptSubmit", { prompt: `Run the smoke suite on ${NEXT_URL}` });

    const session = h.manager.get(sessionId);
    expect(session).toMatchObject({ environment: "next", environmentSource: "inferred", status: "running" });
    expect(h.store.timeline(sessionId, 0, 10).filter((event) => event.kind === "user_message").map((event) => event.text)).toEqual([`Run the smoke suite on ${NEXT_URL}`]);
  });

  it("takes the run's working mode from the first hook that reports it, since SessionStart carries none", async () => {
    const { h, send } = observed();
    await send("SessionStart");
    expect(h.manager.get(sessionId).permissionMode).toBeNull();
    await send("UserPromptSubmit", { prompt: "run the suite", permission_mode: "auto" });
    expect(h.manager.get(sessionId).permissionMode).toBe("auto");
    // A resume from the app runs with it, instead of asking for every permission.
    expect(h.store.getSession(sessionId)?.launch.permissionMode).toBe("auto");
  });

  it("keeps a working mode picked in the app over what later hooks of the run report", async () => {
    const { h, send } = observed();
    await send("SessionStart");
    await send("UserPromptSubmit", { prompt: "run the suite", permission_mode: "default" });
    await h.manager.configure(sessionId, { permissionMode: "acceptEdits" }, ACTOR);
    await send("Stop", { last_assistant_message: "done", permission_mode: "default" });
    expect(h.manager.get(sessionId).permissionMode).toBe("acceptEdits");
    expect(h.store.getSession(sessionId)?.launch.permissionMode).toBe("acceptEdits");
  });

  it("ignores a working mode the app does not know", async () => {
    const { h, send } = observed();
    await send("SessionStart");
    await send("UserPromptSubmit", { prompt: "run the suite", permission_mode: "someFutureMode" });
    expect(h.manager.get(sessionId).permissionMode).toBeNull();
  });

  it("never guesses over a declared HUB_ENV", async () => {
    const { h, send } = observed();
    await send("SessionStart", {}, "dev");
    await send("UserPromptSubmit", { prompt: `Run it on ${NEXT_URL}` }, "dev");
    expect(h.manager.get(sessionId)).toMatchObject({ environment: "dev", environmentSource: "declared" });
  });

  it("never guesses over the owner's choice, even when the owner cleared the environment", async () => {
    const { h, send } = observed();
    await send("SessionStart");
    h.manager.update(sessionId, { environment: null }, ACTOR);
    await send("UserPromptSubmit", { prompt: "now in the next environment" });
    expect(h.manager.get(sessionId)).toMatchObject({ environment: null, environmentSource: "owner" });
  });

  it("gives a declared run the hub resumes its environment's variables, but not a run whose environment was guessed", async () => {
    const declared = observed();
    await declared.send("SessionStart", {}, "next");
    await declared.send("Stop", { last_assistant_message: "Which account should I use?" }, "next");
    await declared.send("SessionEnd", { reason: "other" }, "next");
    await declared.h.manager.message(sessionId, "the QA one", ACTOR);
    expect(declared.h.fake.calls[0]?.env).toMatchObject({ BASE_URL: NEXT_URL, QA_PASSWORD: PASSWORD, HUB_ENV: "next" });

    const guessed = observed();
    await guessed.send("SessionStart");
    await guessed.send("UserPromptSubmit", { prompt: `Run it on ${NEXT_URL}` });
    await guessed.send("Stop", { last_assistant_message: "Which account should I use?" });
    await guessed.send("SessionEnd", { reason: "other" });
    await guessed.h.manager.message(sessionId, "the QA one", ACTOR);
    expect(guessed.h.fake.calls[0]?.env).not.toHaveProperty("BASE_URL");
  });

  it("replaces a guess with a HUB_ENV that arrives on a later hook", async () => {
    const { h, send } = observed();
    await send("SessionStart");
    await send("UserPromptSubmit", { prompt: "now in the next environment" });
    expect(h.manager.get(sessionId).environmentSource).toBe("inferred");
    await send("Stop", { last_assistant_message: "done" }, "dev");
    expect(h.manager.get(sessionId)).toMatchObject({ environment: "dev", environmentSource: "declared" });
  });
});

describe("environments.resolve, for hubctl run --env", () => {
  function harness() {
    const h = makeHarness([]);
    const settings = new SettingsService(h.store);
    settings.update({ projects: [qaProject(h.workDir)] });
    const rpc = new RpcDispatcher({
      manager: h.manager,
      settings,
      info: () => ({ protocolVersion: 1, engineVersion: "t", hostname: "h", platform: "darwin", claudePath: null, claudeVersion: null, auth: [], apiPort: null }),
      refreshAuth: async () => [],
      hubctlPath: null,
      catalog: new CatalogService({ queryFn: h.fake.queryFn, clock: h.clock, settings: () => settings.get(), executable: async () => "/usr/local/bin/claude", childEnv: () => ({}), neutralDir: h.workDir }),
    });
    return { ...h, rpc, settings };
  }

  it("gives a run on this machine the environment's variables, secrets included, and audits only their names", async () => {
    const h = harness();
    const resolved = (await h.rpc.dispatch("environments.resolve", { cwd: path.join(h.workDir, "e2e"), environment: "NEXT" }, { kind: "api" })) as ResolvedEnvironment;
    expect(resolved).toEqual({ name: "next", defined: true, variables: { BASE_URL: NEXT_URL, QA_USER: "qa-robot@example.test", QA_PASSWORD: PASSWORD } });
    const audit = h.store.auditList(5).find((entry) => entry.action === "environment.resolve");
    expect(audit?.detail).toContain("variables=BASE_URL,QA_USER,QA_PASSWORD");
    expect(JSON.stringify(h.store.auditList(50))).not.toContain(PASSWORD);
  });

  it("answers an unknown environment with no variables instead of failing the run", async () => {
    const h = harness();
    expect(await h.rpc.dispatch("environments.resolve", { cwd: h.workDir, environment: "staging" }, { kind: "api" })).toEqual({ name: "staging", defined: false, variables: {} });
  });

  it("is never available to a paired device, not even with full access", async () => {
    const h = harness();
    const full: Caller = { kind: "peer", deviceId: "device-0123456789abcdef", deviceName: "qa-laptop", access: "full" };
    expect(callerMayInvoke(full, "environments.resolve")).toBe(false);
    await expect(h.rpc.dispatch("environments.resolve", { cwd: h.workDir, environment: "next" }, full)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("runs.defaults, for hubctl run", () => {
  it("hands a run the working mode chosen in the app, so a skill's claude -p run does not fall back to asking", async () => {
    const h = makeHarness([]);
    const settings = new SettingsService(h.store);
    const rpc = new RpcDispatcher({
      manager: h.manager,
      settings,
      info: () => ({ protocolVersion: 1, engineVersion: "t", hostname: "h", platform: "darwin", claudePath: null, claudeVersion: null, auth: [], apiPort: null }),
      refreshAuth: async () => [],
      hubctlPath: null,
      catalog: new CatalogService({ queryFn: h.fake.queryFn, clock: h.clock, settings: () => settings.get(), executable: async () => "/usr/local/bin/claude", childEnv: () => ({}), neutralDir: h.workDir }),
    });
    expect(await rpc.dispatch("runs.defaults", {}, { kind: "api" })).toEqual({ permissionMode: "auto" });
    settings.update({ defaultPermissionMode: "acceptEdits" });
    expect(await rpc.dispatch("runs.defaults", {}, { kind: "api" })).toEqual({ permissionMode: "acceptEdits" });
  });
});
