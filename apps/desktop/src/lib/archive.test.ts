import type { SessionStatus } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { isArchived } from "./archive";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const session = (status: SessionStatus, ageDays: number, live = false) => ({ status, live, lastActivityAt: NOW - ageDays * DAY_MS });

describe("isArchived", () => {
  it("files a finished session quiet for longer than the threshold under the archive", () => {
    expect(isArchived(session("done", 2.01), NOW, 2)).toBe(true);
    expect(isArchived(session("error", 30), NOW, 2)).toBe(true);
  });

  it("keeps a session in the main list up to the threshold", () => {
    expect(isArchived(session("done", 2), NOW, 2)).toBe(false);
    expect(isArchived(session("done", 0.5), NOW, 2)).toBe(false);
  });

  it("never archives a session waiting for the owner or one the hub still runs, however old", () => {
    for (const status of ["waiting_input", "waiting_permission", "usage_limit", "deferred"] as const) expect(isArchived(session(status, 90), NOW, 2)).toBe(false);
    expect(isArchived(session("idle", 90, true), NOW, 2)).toBe(false);
  });

  it("never archives a turn nobody has marked done, and archives it once marked", () => {
    expect(isArchived({ ...session("done", 30), needsReview: true }, NOW, 2)).toBe(false);
    expect(isArchived({ ...session("error", 30), needsReview: true }, NOW, 2)).toBe(false);
    expect(isArchived({ ...session("done", 30), needsReview: false }, NOW, 2)).toBe(true);
    expect(isArchived({ ...session("waiting_input", 30), needsReview: false }, NOW, 2)).toBe(true);
  });

  it("follows the configured threshold", () => {
    expect(isArchived(session("done", 5), NOW, 7)).toBe(false);
    expect(isArchived(session("done", 8), NOW, 7)).toBe(true);
  });
});
