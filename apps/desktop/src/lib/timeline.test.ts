import type { TimelineEvent } from "@hub/protocol";
import { describe, expect, it } from "vitest";
import { latestPage, prependOlder } from "./timeline";

const event = (seq: number) => ({ seq }) as TimelineEvent;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => event(from + index));

describe("latestPage", () => {
  it("says older history may exist when the newest page came back full", () => {
    expect(latestPage(range(501, 1000), 500).hasOlder).toBe(true);
  });

  it("says the timeline is complete when the page is not full", () => {
    expect(latestPage(range(1, 40), 500).hasOlder).toBe(false);
  });
});

describe("prependOlder", () => {
  it("puts the older page in front of what is loaded", () => {
    const merged = prependOlder(range(11, 20), range(1, 10), 10);
    expect(merged.events.map((item) => item.seq)).toEqual(range(1, 20).map((item) => item.seq));
    expect(merged.hasOlder).toBe(true);
  });

  it("stops offering more once a short page arrives", () => {
    expect(prependOlder(range(6, 20), range(1, 5), 10).hasOlder).toBe(false);
  });

  it("drops events it already has, so an engine that ignores beforeSeq cannot duplicate the timeline", () => {
    const merged = prependOlder(range(1, 10), range(1, 10), 10);
    expect(merged.events.map((item) => item.seq)).toEqual(range(1, 10).map((item) => item.seq));
    expect(merged.hasOlder).toBe(false);
  });
});
