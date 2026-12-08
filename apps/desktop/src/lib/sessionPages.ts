/** Paging through a device's session list, newest first. */
import type { SessionSummary } from "@hub/protocol";

/** Sessions per list page; the engine's own default, so an engine that ignores paging answers the same. */
export const SESSION_PAGE = 200;

/** The last session of a page: the next page starts after it (activity, then id). */
export interface SessionCursor {
  lastActivityAt: number;
  id: string;
}

/** Where the next page starts, or null when this page was the last (shorter than a full page). */
export function pageCursor(page: readonly SessionSummary[], pageSize = SESSION_PAGE): SessionCursor | null {
  const last = page.at(-1);
  return last && page.length >= pageSize ? { lastActivityAt: last.lastActivityAt, id: last.id } : null;
}
