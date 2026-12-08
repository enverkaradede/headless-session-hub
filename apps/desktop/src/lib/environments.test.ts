import type { Project, SessionSummary } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { ALL_ENVIRONMENTS, NO_ENVIRONMENT, claudeInstructions, draftProblem, environmentTabs, hubctlInvocation, environmentTone, matchesEnvironment, parseWorkItemStates, projectForCwd, runCommand } from "./environments";

const session = (environment: string | null) => ({ environment }) as SessionSummary;
const project = (directory: string): Project => ({ id: directory, name: directory, directory, environments: [] });

describe("environment tabs", () => {
  it("groups names case-insensitively under the most common spelling, alphabetically, and counts the rest", () => {
    const { tabs, unassigned } = environmentTabs([session("next"), session("dev"), session("Dev"), session("dev"), session(null)]);
    expect(tabs).toEqual([
      { key: "dev", name: "dev", count: 3 },
      { key: "next", name: "next", count: 1 },
    ]);
    expect(unassigned).toBe(1);
  });

  it("filters by tab key, by 'no environment' and by 'all'", () => {
    expect(matchesEnvironment(session("Dev"), "dev")).toBe(true);
    expect(matchesEnvironment(session("next"), "dev")).toBe(false);
    expect(matchesEnvironment(session(null), NO_ENVIRONMENT)).toBe(true);
    expect(matchesEnvironment(session("dev"), NO_ENVIRONMENT)).toBe(false);
    expect(matchesEnvironment(session(null), ALL_ENVIRONMENTS)).toBe(true);
  });
});

describe("environment colours", () => {
  it("gives well-known environments distinct, fixed colours and any other name a stable one", () => {
    expect(new Set(["dev", "next", "test", "prod"].map(environmentTone)).size).toBe(4);
    expect(environmentTone("DEV")).toBe(environmentTone("dev"));
    expect(environmentTone("feature-42")).toBe(environmentTone("feature-42"));
  });
});

describe("project lookup in the form", () => {
  it("finds the deepest project, ignores prefix siblings and folds Windows paths", () => {
    const projects = [project("/work/app"), project("/work/app/e2e"), project("C:\\Work\\Qa")];
    expect(projectForCwd(projects, "/work/app/e2e/x")?.directory).toBe("/work/app/e2e");
    expect(projectForCwd(projects, "/work/app/")?.directory).toBe("/work/app");
    expect(projectForCwd(projects, "/work/application")).toBeNull();
    expect(projectForCwd(projects, "c:/work/qa/suite")?.directory).toBe("C:\\Work\\Qa");
    expect(projectForCwd(projects, "")).toBeNull();
  });

  it("runs the bundled hubctl by its full path, quoted for the device's shell", () => {
    expect(runCommand("next", "/Applications/Session Hub.app/Contents/MacOS/hubctl", "darwin")).toBe(`'/Applications/Session Hub.app/Contents/MacOS/hubctl' run --env next -- -p "…"`);
    expect(runCommand("next", "C:\\Program Files\\Session Hub\\hubctl.exe", "win32")).toBe(`& "C:\\Program Files\\Session Hub\\hubctl.exe" run --env next -- -p "…"`);
    expect(runCommand("dev", null, "darwin")).toBe(`hubctl run --env dev -- -p "…"`);
  });

  it("quotes a path for bash even with a quote in it, and with forward slashes for Git Bash on Windows", () => {
    expect(hubctlInvocation("/Users/o'neil/hubctl", "bash")).toBe(`'/Users/o'\\''neil/hubctl'`);
    expect(hubctlInvocation("C:\\Program Files\\Session Hub\\hubctl.exe", "bash")).toBe(`'C:/Program Files/Session Hub/hubctl.exe'`);
  });

  it("teaches Claude which work item state goes to which environment", () => {
    const shop: Project = {
      id: "p",
      name: "shop",
      directory: "/work/shop",
      environments: [
        { id: "e1", name: "dev", variables: [], workItemStates: ["Resolved"] },
        { id: "e2", name: "next", variables: [], workItemStates: ["Next Merged"] },
      ],
    };
    const text = claudeInstructions(shop, null);
    expect(text).toContain("- Resolved → `--env dev`");
    expect(text).toContain("- Next Merged → `--env next`");
    expect(claudeInstructions({ ...shop, environments: shop.environments.map((environment) => ({ ...environment, workItemStates: [] })) }, null)).not.toContain("Azure DevOps");
  });

  it("reads typed states as a clean list", () => {
    expect(parseWorkItemStates(" Next Merged, ,next merged,Resolved ")).toEqual(["Next Merged", "Resolved"]);
    expect(parseWorkItemStates("")).toEqual([]);
  });

  it("teaches Claude the environments and variable names, never a value", () => {
    const shop: Project = {
      id: "p",
      name: "shop",
      directory: "/work/shop",
      environments: [
        { id: "e1", name: "dev", variables: [{ name: "BASE_URL", value: "https://dev.example.test", secret: false }, { name: "QA_PASSWORD", value: "pw-dev-123", secret: true }] },
        { id: "e2", name: "next", variables: [{ name: "BASE_URL", value: "https://next.example.test", secret: false }] },
      ],
    };
    const text = claudeInstructions(shop, "/Applications/Session Hub.app/Contents/MacOS/hubctl");
    expect(text).toContain("environments: dev, next.");
    expect(text).toContain(`'/Applications/Session Hub.app/Contents/MacOS/hubctl' run --env dev -- -p "<prompt>"`);
    expect(text).toContain("($BASE_URL, $QA_PASSWORD)");
    expect(text).not.toContain("example.test");
    expect(text).not.toContain("pw-dev-123");
  });
});

describe("environment variable drafts", () => {
  const variable = (name: string, value = "x", secret = false) => ({ name, value, secret });

  it("accepts a well-formed set, trimming names", () => {
    expect(draftProblem([variable("BASE_URL", "https://dev.example.test"), variable(" QA_PASSWORD ", "pw", true)])).toBeNull();
  });

  it("explains in Turkish what is wrong with the first bad row", () => {
    expect(draftProblem([variable("")])).toBe("Her değişkenin bir adı olmalı");
    expect(draftProblem([variable("1URL")])).toMatch(/rakamla başlamamalı/);
    expect(draftProblem([variable("anthropic_api_key")])).toMatch(/Claude girişini/);
    expect(draftProblem([variable("HUB_ENV")])).toMatch(/Session Hub'a ayrılmış/);
    expect(draftProblem([variable("A"), variable("A")])).toBe("A iki kez tanımlı");
    expect(draftProblem([variable("BIG", "x".repeat(10_001))])).toMatch(/çok uzun/);
  });
});
