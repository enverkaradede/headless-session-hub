import type { Project, SessionSummary } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { ALL_ENVIRONMENTS, NO_ENVIRONMENT, draftProblem, environmentCommand, environmentTabs, environmentTone, matchesEnvironment, projectForCwd } from "./environments";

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

  it("writes the script line in the device's shell", () => {
    expect(environmentCommand("next", "darwin")).toBe('HUB_ENV=next claude -p "…"');
    expect(environmentCommand("next", "win32")).toBe('$env:HUB_ENV="next"; claude -p "…"');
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
