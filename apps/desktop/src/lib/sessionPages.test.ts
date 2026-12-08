import type { SessionSummary } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { pageCursor } from "./sessionPages";

const row = (id: string, lastActivityAt: number) => ({ id, lastActivityAt }) as SessionSummary;

describe("pageCursor", () => {
  it("continues after the page's own last row, whatever older session arrived through an event", () => {
    expect(pageCursor([row("a", 300), row("b", 200), row("c", 200)], 3)).toEqual({ lastActivityAt: 200, id: "c" });
  });

  it("stops after a page shorter than a full one", () => {
    expect(pageCursor([row("a", 300)], 3)).toBeNull();
    expect(pageCursor([], 3)).toBeNull();
  });
});
