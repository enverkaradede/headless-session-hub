/** Responsive layout decisions for the session view, kept pure so they can be tested without a DOM. */

/** From this session-area width on, an opened subagent docks beside the chat instead of covering it. */
export const DOCK_MIN_AREA_WIDTH = 1180;
/** Share of the session area the docked pane takes before clamping. */
const DOCK_SHARE = 0.42;
export const DOCK_MIN_WIDTH = 440;
export const DOCK_MAX_WIDTH = 760;
/** Space between the docked pane and the area's edges (and the chat). */
export const DOCK_GAP = 12;
/** The chat never gets narrower than this while a pane is docked. */
export const MIN_CHAT_WIDTH = 640;

export type SubagentLayout =
  | { mode: "overlay" }
  /** `reserved` is the width taken from the chat: the pane plus a gap on each side. */
  | { mode: "dock"; paneWidth: number; reserved: number };

/** How an opened subagent pane fits a session area `areaWidth` pixels wide. */
export function subagentLayout(areaWidth: number): SubagentLayout {
  if (areaWidth < DOCK_MIN_AREA_WIDTH) return { mode: "overlay" };
  const roomLeft = areaWidth - MIN_CHAT_WIDTH - 2 * DOCK_GAP;
  const paneWidth = Math.floor(Math.min(DOCK_MAX_WIDTH, roomLeft, Math.max(DOCK_MIN_WIDTH, areaWidth * DOCK_SHARE)));
  return { mode: "dock", paneWidth, reserved: paneWidth + 2 * DOCK_GAP };
}

/** Vertical extent of an element or a viewport, as getBoundingClientRect() reports it. */
export interface VerticalSpan {
  top: number;
  bottom: number;
}

/** Share (0..1) of `slot`'s height that lies inside `viewport`. */
export function visibleFraction(slot: VerticalSpan, viewport: VerticalSpan): number {
  const height = slot.bottom - slot.top;
  if (height <= 0) return 0;
  const visible = Math.min(slot.bottom, viewport.bottom) - Math.max(slot.top, viewport.top);
  return Math.max(0, visible) / height;
}

/**
 * Widest the session's column grows; keep in sync with `.session-column` in styles.css. Tool rows and cards
 * fill it; prose bubbles keep their own reading cap (Timeline).
 */
export const SESSION_COLUMN_MAX = 1600;
const GUTTER_SHARE = 0.04;
const GUTTER_MIN = 32;
const GUTTER_MAX = 64;

/**
 * Side padding of every session column, from the whole session area's width rather than each column's own:
 * header, timeline and composer keep one left edge, and a docking pane does not shift the chat's text.
 */
export function sessionGutter(areaWidth: number): number {
  return Math.round(Math.min(GUTTER_MAX, Math.max(GUTTER_MIN, areaWidth * GUTTER_SHARE)));
}

/**
 * Room the header gives up while a pane is docked. Only the part beyond the column cap: below it the header
 * column already starts where the chat's does, and narrowing it would re-wrap its meta line and make the
 * whole view jump.
 */
export function headerReserve(areaWidth: number, reserved: number): number {
  return Math.max(0, Math.min(reserved, areaWidth - SESSION_COLUMN_MAX));
}

/** The app's sidebar beside every page. */
export const SIDEBAR_WIDTH = 312;

/**
 * From this window width on, the session's details and controls (status, environment, model, working mode,
 * folder, cost, labels) leave the header for a column on the right. It follows the window, not the session
 * area, so a docking subagent never makes it come and go. It opens only where the area left beside it still
 * docks a subagent: a narrower threshold would make a wider window lose the dock.
 */
export const INFO_PANEL_MIN_WINDOW = 1820;
const INFO_PANEL_SHARE = 0.15;
export const INFO_PANEL_MIN_WIDTH = 320;
export const INFO_PANEL_MAX_WIDTH = 400;

/** Width of the session's details column in a window `windowWidth` pixels wide, or 0 when it stays in the header. */
export function infoPanelWidth(windowWidth: number): number {
  if (windowWidth < INFO_PANEL_MIN_WINDOW) return 0;
  return Math.round(Math.min(INFO_PANEL_MAX_WIDTH, Math.max(INFO_PANEL_MIN_WIDTH, windowWidth * INFO_PANEL_SHARE)));
}

/** Forms and settings: label, hint and control stay close together at this width. */
export const FORM_PAGE_MAX = 760;
/** A page that puts things side by side (project cards, the new-session context panel). */
export const WIDE_PAGE_MAX = 1240;
/** From this page-area width on, side-by-side content has room. */
export const WIDE_PAGE_MIN_AREA = DOCK_MIN_AREA_WIDTH;

/**
 * Max width of a form page. Rows never stretch, since a toggle far from its label is hard to follow; only
 * a page with independent side-by-side content (`spreads`) grows, and only when the area has room for it.
 */
export function formPageWidth(areaWidth: number, spreads: boolean): number {
  return spreads && areaWidth >= WIDE_PAGE_MIN_AREA ? WIDE_PAGE_MAX : FORM_PAGE_MAX;
}
