import { describe, expect, it } from "vitest";
import { autoGrowHeight } from "./useAutoGrow";

describe("autoGrowHeight", () => {
  it("shows a short message, or a placeholder wrapped onto two lines, without a scrollbar", () => {
    expect(autoGrowHeight(40, 2, 220)).toEqual({ height: 42, scrolls: false });
    expect(autoGrowHeight(64, 2, 220)).toEqual({ height: 66, scrolls: false });
  });

  it("grows up to the cap and scrolls past it", () => {
    expect(autoGrowHeight(218, 2, 220)).toEqual({ height: 220, scrolls: false });
    expect(autoGrowHeight(219, 2, 220)).toEqual({ height: 220, scrolls: true });
    expect(autoGrowHeight(900, 2, 220)).toEqual({ height: 220, scrolls: true });
  });
});
