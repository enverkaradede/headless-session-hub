import { randomUUID } from "node:crypto";
import path from "node:path";
import { REDACTED_SECRET, type Caller, type EngineSettings, type Project } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { CatalogService } from "../src/catalog.ts";
import { environmentRenames, projectForDirectory, resolveEnvironment } from "../src/environments.ts";
import { CompatLayer } from "../src/hooks/compat.ts";
import { maskText } from "../src/masking.ts";
import { RpcDispatcher } from "../src/rpc.ts";
import { SettingsService } from "../src/settings.ts";
import { ACTOR, makeHarness, msg } from "./helpers.ts";

const FULL_PEER: Caller = { kind: "peer", deviceId: "device-0123456789abcdef", deviceName: "qa-laptop", access: "full" };
const PASSWORD = "s3cret-qa-password";

function project(directory: string, environments: Array<{ name: string; variables?: Project["environments"][number]["variables"] }>): Project {
  return {
    id: randomUUID(),
    name: path.basename(directory),
    directory,
    environments: environments.map((environment) => ({ id: randomUUID(), name: environment.name, variables: environment.variables ?? [] })),
  };
}

/** A session that finishes its first turn and then waits for input until closed. */
const idleScript = async function* (ctx: { nextUserText(): Promise<string | null> }) {
  await ctx.nextUserText();
  yield msg.init();
  yield msg.result("ok");
  await ctx.nextUserText();
};

describe("project lookup by working directory", () => {
  const app = project("/work/app", [{ name: "dev" }]);
  const nested = project("/work/app/e2e", [{ name: "next" }]);

  it("picks the deepest project that holds the directory", () => {
    expect(projectForDirectory([app, nested], "/work/app/e2e/specs", "darwin")?.id).toBe(nested.id);
    expect(projectForDirectory([app, nested], "/work/app/src", "darwin")?.id).toBe(app.id);
    expect(projectForDirectory([app, nested], "/work/app", "darwin")?.id).toBe(app.id);
  });

  it("does not match a sibling directory that only shares a prefix", () => {
    expect(projectForDirectory([app], "/work/application", "darwin")).toBeNull();
  });

  it("compares Windows paths without regard to case or slash direction", () => {
    const windows = project("C:\\Work\\App", [{ name: "dev" }]);
    expect(projectForDirectory([windows], "c:/work/app/tests", "win32")?.id).toBe(windows.id);
  });

  it("resolves a script's HUB_ENV case-insensitively to the defined spelling, and keeps unknown names as given", () => {
    const qa = project("/work/qa", [{ name: "Next", variables: [{ name: "BASE_URL", value: "https://next.example.test", secret: false }] }]);
    expect(resolveEnvironment([qa], "/work/qa", "next", "darwin")).toEqual({ name: "Next", variables: { BASE_URL: "https://next.example.test" }, defined: true });
    expect(resolveEnvironment([qa], "/work/qa", "prod", "darwin")).toEqual({ name: "prod", variables: {}, defined: false });
    expect(resolveEnvironment([qa], "/elsewhere", "next", "darwin")).toEqual({ name: "next", variables: {}, defined: false });
  });

  it("reports renamed environments only for projects and environments that kept their ids", () => {
    const before = project("/work/app", [{ name: "dev" }, { name: "next" }]);
    const after: Project = { ...before, environments: before.environments.map((environment) => (environment.name === "dev" ? { ...environment, name: "develop" } : environment)) };
    expect(environmentRenames([before], [after])).toEqual([{ from: "dev", to: "develop", directory: "/work/app" }]);
    expect(environmentRenames([before], [project("/work/app", [{ name: "develop" }])])).toEqual([]);
  });
});

describe("sessions in an environment", () => {
  it("starts with the project environment's variables and HUB_ENV, explicit env winning over the project's", async () => {
    const h = makeHarness([idleScript]);
    h.setSettings({
      projects: [
        project(h.workDir, [
          { name: "dev", variables: [{ name: "BASE_URL", value: "https://dev.example.test", secret: false }, { name: "LOG_LEVEL", value: "info", secret: false }] },
        ]),
      ],
    });
    const session = await h.manager.start({ cwd: h.workDir, prompt: "run the smoke suite", environment: "DEV", env: { LOG_LEVEL: "debug" } }, ACTOR);
    expect(session.environment).toBe("dev");
    expect(h.store.getSession(session.id)?.launch.env).toEqual({ BASE_URL: "https://dev.example.test", LOG_LEVEL: "debug", HUB_ENV: "dev" });
  });

  it("keeps an environment that no project defines, with HUB_ENV and no other variables", async () => {
    const h = makeHarness([idleScript]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "go", environment: "staging" }, ACTOR);
    expect(session.environment).toBe("staging");
    expect(h.store.getSession(session.id)?.launch.env).toEqual({ HUB_ENV: "staging" });
  });

  it("sets no environment and no variables when none is chosen", async () => {
    const h = makeHarness([idleScript]);
    const session = await h.manager.start({ cwd: h.workDir, prompt: "go" }, ACTOR);
    expect(session.environment).toBeNull();
    expect(h.store.getSession(session.id)?.launch.env).toBeUndefined();
  });

  it("filters the list by environment and relabels or clears a session's environment", async () => {
    const h = makeHarness([idleScript, idleScript]);
    const dev = await h.manager.start({ cwd: h.workDir, prompt: "a", environment: "dev" }, ACTOR);
    await h.manager.start({ cwd: h.workDir, prompt: "b", environment: "next" }, ACTOR);
    expect(h.manager.list({ environment: "DEV", limit: 50 }).map((session) => session.id)).toEqual([dev.id]);

    expect(h.manager.update(dev.id, { environment: "next" }, ACTOR).environment).toBe("next");
    expect(h.manager.list({ environment: "next", limit: 50 })).toHaveLength(2);
    expect(h.manager.update(dev.id, { environment: null }, ACTOR).environment).toBeNull();
    // Relabelling never rewrites the variables the session started with.
    expect(h.store.getSession(dev.id)?.launch.env).toEqual({ HUB_ENV: "dev" });
  });

  it("rejects environment names a shell script could not pass as HUB_ENV", async () => {
    const h = makeHarness([]);
    await expect(h.manager.start({ cwd: h.workDir, prompt: "go", environment: "dev; rm -rf /" }, ACTOR)).rejects.toThrow();
  });
});

describe("claude -p runs that carry HUB_ENV", () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const envelope = (cwd: string, hubEnv: string | null | undefined) => ({
    event: "SessionStart" as const,
    entrypoint: "sdk-cli",
    hubRun: null,
    ...(hubEnv === undefined ? {} : { hubEnv }),
    payload: { session_id: sessionId, transcript_path: "/tmp/t.jsonl", cwd, hook_event_name: "SessionStart" },
  });

  it("registers the run in the project's environment, with the project's spelling", async () => {
    const h = makeHarness([]);
    h.setSettings({ projects: [project(h.workDir, [{ name: "Next" }])] });
    const compat = new CompatLayer(h.manager, h.clock, () => ({ ...h.store.loadSettings(), projects: [project(h.workDir, [{ name: "Next" }])] }));
    await compat.handle(envelope(h.workDir, "next"), new AbortController().signal);
    expect(h.manager.get(sessionId).environment).toBe("Next");
  });

  it("ignores a malformed HUB_ENV and an envelope from a hubctl that predates environments", async () => {
    const h = makeHarness([]);
    const compat = new CompatLayer(h.manager, h.clock, () => h.store.loadSettings());
    await compat.handle(envelope(h.workDir, "$(whoami)"), new AbortController().signal);
    expect(h.manager.get(sessionId).environment).toBeNull();

    const older = makeHarness([]);
    await new CompatLayer(older.manager, older.clock, () => older.store.loadSettings()).handle(envelope(older.workDir, undefined), new AbortController().signal);
    expect(older.manager.get(sessionId).environment).toBeNull();
  });
});

describe("project settings", () => {
  function harnessWithRpc() {
    const h = makeHarness([idleScript, idleScript, idleScript]);
    const settings = new SettingsService(h.store);
    const rpc = new RpcDispatcher({
      manager: h.manager,
      settings,
      info: () => ({ protocolVersion: 1, engineVersion: "t", hostname: "h", platform: "darwin", claudePath: null, claudeVersion: null, auth: [], apiPort: null }),
      refreshAuth: async () => [],
      hubctlPath: null,
      catalog: new CatalogService({ queryFn: h.fake.queryFn, clock: h.clock, settings: () => settings.get(), executable: async () => "/usr/local/bin/claude", childEnv: () => ({}), neutralDir: h.workDir }),
    });
    return { ...h, settings, rpc };
  }

  const withSecret = (directory: string) =>
    project(directory, [{ name: "dev", variables: [{ name: "BASE_URL", value: "https://dev.example.test", secret: false }, { name: "QA_PASSWORD", value: PASSWORD, secret: true }] }]);

  it("never sends a secret value to a paired device, from settings.get or from the settings.update reply", async () => {
    const h = harnessWithRpc();
    h.settings.update({ projects: [withSecret(h.workDir)], webhooks: [{ id: randomUUID(), url: "https://hooks.example.test/x", events: ["session.completed"], secret: "webhook-signing-secret-123", enabled: true }] });

    const read = (await h.rpc.dispatch("settings.get", {}, FULL_PEER)) as EngineSettings;
    const written = (await h.rpc.dispatch("settings.update", { warmIdleMinutes: 5 }, FULL_PEER)) as EngineSettings;
    for (const payload of [read, written]) {
      const text = JSON.stringify(payload);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain("webhook-signing-secret-123");
      expect(text).toContain("https://dev.example.test");
      // Exactly the marker, not a masked string: saving it back must mean "unchanged", never a new password.
      expect(payload.projects[0]?.environments[0]?.variables.find((variable) => variable.secret)?.value).toBe(REDACTED_SECRET);
    }
    const local = JSON.stringify(await h.rpc.dispatch("settings.get", {}, { kind: "local" }));
    expect(local).toContain(PASSWORD);
  });

  it("keeps a secret a device sends back redacted, and refuses a redacted value it cannot restore", async () => {
    const h = harnessWithRpc();
    h.settings.update({ projects: [withSecret(h.workDir)] });
    const seen = h.settings.redacted().projects;
    h.settings.update({ projects: seen });
    expect(h.settings.get().projects[0]?.environments[0]?.variables.find((variable) => variable.name === "QA_PASSWORD")?.value).toBe(PASSWORD);

    const renamedVariable = seen.map((entry) => ({ ...entry, environments: entry.environments.map((environment) => ({ ...environment, variables: environment.variables.map((variable) => (variable.secret ? { ...variable, name: "QA_PASS" } : variable)) })) }));
    expect(() => h.settings.update({ projects: renamedVariable })).toThrow(/Enter a value/);
    expect(REDACTED_SECRET).not.toBe(PASSWORD);
  });

  it("masks a secret value in everything that leaves the device", () => {
    const h = harnessWithRpc();
    h.settings.update({ projects: [withSecret(h.workDir)] });
    expect(maskText(`logging in with ${PASSWORD} now`)).not.toContain(PASSWORD);
  });

  it("rejects a work item state mapped to two environments of one project", () => {
    const h = harnessWithRpc();
    const both = project(h.workDir, [{ name: "dev" }, { name: "next" }]);
    const mapped = { ...both, environments: both.environments.map((environment) => ({ ...environment, workItemStates: ["Resolved"] })) };
    expect(() => h.settings.update({ projects: [mapped] })).toThrow(/Resolved is mapped to both dev and next/);
  });

  it("rejects duplicate environment names, reserved HUB_ variables and auth variables", () => {
    const h = harnessWithRpc();
    expect(() => h.settings.update({ projects: [project(h.workDir, [{ name: "dev" }, { name: "DEV" }])] })).toThrow(/two environments/);
    expect(() => h.settings.update({ projects: [project(h.workDir, [{ name: "dev", variables: [{ name: "HUB_ENV", value: "x", secret: false }] }])] })).toThrow(/reserved/);
    expect(() => h.settings.update({ projects: [project(h.workDir, [{ name: "dev", variables: [{ name: "ANTHROPIC_API_KEY", value: "x", secret: true }] }])] })).toThrow(/auth/);
    expect(() => h.settings.update({ projects: [project("relative/dir", [])] })).toThrow(/absolute/);
  });

  it("moves sessions along when an environment is renamed, but only those inside that project", async () => {
    const h = harnessWithRpc();
    const app = project(h.workDir, [{ name: "dev" }]);
    await h.rpc.dispatch("settings.update", { projects: [app] }, { kind: "local" });
    const inside = await h.manager.start({ cwd: h.workDir, prompt: "a", environment: "dev" }, ACTOR);
    const outsideCwd = path.dirname(h.workDir);
    h.setSettings({ allowedDirectories: [h.workDir, outsideCwd] });
    const outside = await h.manager.start({ cwd: outsideCwd, prompt: "b", environment: "dev" }, ACTOR);

    const renamed: Project = { ...app, environments: app.environments.map((environment) => ({ ...environment, name: "develop" })) };
    await h.rpc.dispatch("settings.update", { projects: [renamed] }, { kind: "local" });
    expect(h.manager.get(inside.id).environment).toBe("develop");
    expect(h.manager.get(outside.id).environment).toBe("dev");
  });
});
