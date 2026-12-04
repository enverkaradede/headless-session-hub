import type { Project, SessionSummary } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { isAllowedDirectory, isInsideDirectory, projectsCoveredBy, projectsUncoveredWithout, recentSessionsIn } from "./environments";

const project = (name: string, directory: string): Project => ({ id: `00000000-0000-4000-8000-${name.padStart(12, "0")}`, name, directory, environments: [] });

describe("isInsideDirectory", () => {
  it("accepts the directory itself and anything below it", () => {
    expect(isInsideDirectory("/Users/qa/e2e", "/Users/qa/e2e")).toBe(true);
    expect(isInsideDirectory("/Users/qa/e2e/specs", "/Users/qa/e2e")).toBe(true);
    expect(isInsideDirectory("/Users/qa/e2e/specs", "/Users/qa/e2e/")).toBe(true);
  });

  it("rejects a sibling that only shares a name prefix", () => {
    expect(isInsideDirectory("/Users/qa/e2e-old", "/Users/qa/e2e")).toBe(false);
    expect(isInsideDirectory("C:\\Users\\Erdem\\Ceiba2", "C:\\Users\\Erdem\\Ceiba")).toBe(false);
  });

  it("compares Windows paths without regard to case or slash direction", () => {
    expect(isInsideDirectory("c:/users/erdemşen/ceiba/tests", "C:\\Users\\ErdemŞen\\Ceiba")).toBe(true);
  });

  it("keeps POSIX paths case-sensitive", () => {
    expect(isInsideDirectory("/users/qa/e2e", "/Users/qa/e2e")).toBe(false);
  });

  it("treats the filesystem root as holding everything", () => {
    expect(isInsideDirectory("/Users/qa", "/")).toBe(true);
  });

  it("rejects empty input", () => {
    expect(isInsideDirectory("", "/Users/qa")).toBe(false);
    expect(isInsideDirectory("/Users/qa", "")).toBe(false);
  });
});

describe("isAllowedDirectory", () => {
  it("is true when any allowlist entry holds the directory", () => {
    expect(isAllowedDirectory("/Users/qa/e2e/specs", ["/tmp", "/Users/qa"])).toBe(true);
    expect(isAllowedDirectory("/Users/qa/e2e", [])).toBe(false);
  });
});

describe("projects and the allowlist", () => {
  const projects = [project("e2e", "/Users/qa/e2e"), project("api", "/Users/qa/mobile-api"), project("other", "/opt/other")];

  it("lists the projects an allowlist entry covers", () => {
    expect(projectsCoveredBy(projects, "/Users/qa").map((item) => item.name)).toEqual(["e2e", "api"]);
    expect(projectsCoveredBy(projects, "/Users/qa/e2e/specs")).toEqual([]);
  });

  it("names the projects that removing an entry would leave without permission", () => {
    expect(projectsUncoveredWithout(projects, ["/Users/qa", "/opt/other"], "/Users/qa").map((item) => item.name)).toEqual(["e2e", "api"]);
  });

  it("does not count projects another entry still covers", () => {
    expect(projectsUncoveredWithout(projects, ["/Users/qa", "/Users/qa/e2e"], "/Users/qa").map((item) => item.name)).toEqual(["api"]);
  });

  it("does not count projects that were not covered before the removal", () => {
    expect(projectsUncoveredWithout(projects, ["/Users/qa/e2e"], "/Users/qa/e2e").map((item) => item.name)).toEqual(["e2e"]);
  });
});

describe("recentSessionsIn", () => {
  const session = (id: string, cwd: string, lastActivityAt: number) => ({ id, cwd, lastActivityAt }) as SessionSummary;
  const sessions = [
    session("a", "/Users/qa/e2e", 100),
    session("b", "/Users/qa/e2e/specs", 300),
    session("c", "/Users/qa/e2e-old", 400),
    session("d", "/Users/qa/e2e", 200),
    session("e", "/opt/other", 500),
  ];

  it("returns the sessions in the directory and below it, newest first", () => {
    expect(recentSessionsIn(sessions, "/Users/qa/e2e", 10).map((item) => item.id)).toEqual(["b", "d", "a"]);
  });

  it("stops at the limit", () => {
    expect(recentSessionsIn(sessions, "/Users/qa/e2e", 2).map((item) => item.id)).toEqual(["b", "d"]);
  });

  it("returns nothing for an empty directory", () => {
    expect(recentSessionsIn(sessions, "", 5)).toEqual([]);
  });
});
