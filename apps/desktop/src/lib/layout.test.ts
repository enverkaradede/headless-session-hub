import { describe, expect, it } from "vitest";
import {
  DOCK_MAX_WIDTH,
  DOCK_MIN_AREA_WIDTH,
  DOCK_MIN_WIDTH,
  FORM_PAGE_MAX,
  INFO_PANEL_MAX_WIDTH,
  INFO_PANEL_MIN_WIDTH,
  INFO_PANEL_MIN_WINDOW,
  MIN_CHAT_WIDTH,
  SIDEBAR_WIDTH,
  SESSION_COLUMN_MAX,
  WIDE_PAGE_MAX,
  WIDE_PAGE_MIN_AREA,
  formPageWidth,
  headerReserve,
  infoPanelWidth,
  sessionGutter,
  subagentLayout,
  visibleFraction,
} from "./layout";

describe("subagentLayout", () => {
  it("overlays the subagent on the chat when the session area is narrower than the dock threshold", () => {
    expect(subagentLayout(DOCK_MIN_AREA_WIDTH - 1)).toEqual({ mode: "overlay" });
    expect(subagentLayout(900)).toEqual({ mode: "overlay" });
  });

  it("treats an unmeasured area (0) as narrow", () => {
    expect(subagentLayout(0)).toEqual({ mode: "overlay" });
  });

  it("docks the subagent beside the chat from the threshold on", () => {
    const layout = subagentLayout(DOCK_MIN_AREA_WIDTH);
    expect(layout.mode).toBe("dock");
  });

  it("keeps the chat at least MIN_CHAT_WIDTH wide whenever it docks", () => {
    for (let width = DOCK_MIN_AREA_WIDTH; width <= 3200; width += 37) {
      const layout = subagentLayout(width);
      if (layout.mode !== "dock") throw new Error(`expected dock at ${width}`);
      expect(width - layout.reserved).toBeGreaterThanOrEqual(MIN_CHAT_WIDTH);
    }
  });

  it("clamps the pane between its minimum and maximum width", () => {
    const narrow = subagentLayout(DOCK_MIN_AREA_WIDTH);
    const wide = subagentLayout(3840);
    if (narrow.mode !== "dock" || wide.mode !== "dock") throw new Error("expected dock");
    expect(narrow.paneWidth).toBeGreaterThanOrEqual(DOCK_MIN_WIDTH);
    expect(wide.paneWidth).toBe(DOCK_MAX_WIDTH);
  });

  it("returns whole pixels so the pane and the reserved space line up exactly", () => {
    const layout = subagentLayout(1387);
    if (layout.mode !== "dock") throw new Error("expected dock");
    expect(Number.isInteger(layout.paneWidth)).toBe(true);
    expect(Number.isInteger(layout.reserved)).toBe(true);
    expect(layout.reserved).toBeGreaterThan(layout.paneWidth);
  });
});

describe("visibleFraction", () => {
  const viewport = { top: 100, bottom: 700 };

  it("is 1 for a slot fully inside the viewport", () => {
    expect(visibleFraction({ top: 200, bottom: 280 }, viewport)).toBe(1);
  });

  it("is 0 for a slot scrolled above or below the viewport", () => {
    expect(visibleFraction({ top: -300, bottom: -220 }, viewport)).toBe(0);
    expect(visibleFraction({ top: 700, bottom: 780 }, viewport)).toBe(0);
  });

  it("is the share of the slot's height that is on screen when it is cut by an edge", () => {
    expect(visibleFraction({ top: 60, bottom: 140 }, viewport)).toBe(0.5);
    expect(visibleFraction({ top: 680, bottom: 760 }, viewport)).toBe(0.25);
  });

  it("is 0 for a slot without height (not laid out)", () => {
    expect(visibleFraction({ top: 200, bottom: 200 }, viewport)).toBe(0);
  });
});

describe("headerReserve", () => {
  it("keeps the header full width while the chat column is not capped, so docking never re-wraps it", () => {
    expect(headerReserve(1328, 581)).toBe(0);
    expect(headerReserve(SESSION_COLUMN_MAX, 581)).toBe(0);
  });

  it("gives up only the room beyond the column cap, so header and chat columns share a left edge", () => {
    expect(headerReserve(SESSION_COLUMN_MAX + 200, 581)).toBe(200);
    expect(headerReserve(SESSION_COLUMN_MAX + 1000, 784)).toBe(784);
  });

  it("reserves nothing while no pane is docked", () => {
    expect(headerReserve(2248, 0)).toBe(0);
  });
});

describe("sessionGutter", () => {
  it("grows with the session area between 32 and 64 pixels", () => {
    expect(sessionGutter(600)).toBe(32);
    expect(sessionGutter(1328)).toBe(53);
    expect(sessionGutter(2248)).toBe(64);
  });
});

describe("formPageWidth", () => {
  it("keeps forms at reading width unless the page has something to spread out", () => {
    expect(formPageWidth(2000, false)).toBe(FORM_PAGE_MAX);
  });

  it("keeps forms at reading width on a narrow area even when the page could spread", () => {
    expect(formPageWidth(WIDE_PAGE_MIN_AREA - 1, true)).toBe(FORM_PAGE_MAX);
  });

  it("widens a page with side-by-side content from the wide threshold on", () => {
    expect(formPageWidth(WIDE_PAGE_MIN_AREA, true)).toBe(WIDE_PAGE_MAX);
  });
});


describe("infoPanelWidth", () => {
  it("keeps the details in the header below the breakpoint (a 1512 or 1728 px laptop screen)", () => {
    expect(infoPanelWidth(960)).toBe(0);
    expect(infoPanelWidth(1512)).toBe(0);
    expect(infoPanelWidth(1728)).toBe(0);
    expect(infoPanelWidth(INFO_PANEL_MIN_WINDOW - 1)).toBe(0);
  });

  it("opens a details column from the breakpoint, growing with the window within its bounds", () => {
    expect(infoPanelWidth(INFO_PANEL_MIN_WINDOW)).toBe(INFO_PANEL_MIN_WIDTH);
    expect(infoPanelWidth(2560)).toBe(384);
    expect(infoPanelWidth(3440)).toBe(INFO_PANEL_MAX_WIDTH);
  });

  it("leaves a 2560 px window little empty margin beside the chat (Erdem's monitor)", () => {
    const area = 2560 - SIDEBAR_WIDTH - infoPanelWidth(2560);
    const margins = area - Math.min(area, SESSION_COLUMN_MAX);
    expect(margins).toBeLessThan(300);
  });

  it("never squeezes the chat below its minimum next to the details column", () => {
    for (const windowWidth of [INFO_PANEL_MIN_WINDOW, 1920, 2560, 3440]) {
      expect(windowWidth - SIDEBAR_WIDTH - infoPanelWidth(windowWidth)).toBeGreaterThanOrEqual(1000);
    }
  });

  it("never takes the subagent dock away from a window that is wider than one that has it", () => {
    let docked = false;
    for (let windowWidth = 960; windowWidth <= 3840; windowWidth += 4) {
      const area = windowWidth - SIDEBAR_WIDTH - infoPanelWidth(windowWidth);
      const docks = subagentLayout(area).mode === "dock";
      if (docked) expect(docks, `window ${windowWidth}`).toBe(true);
      docked ||= docks;
    }
    expect(docked).toBe(true);
  });
});
