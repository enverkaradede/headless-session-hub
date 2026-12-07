/** Paging a session timeline from its newest end backwards, without duplicates. */
import type { TimelineEvent } from "@hub/protocol";

export interface TimelineWindow {
  events: TimelineEvent[];
  /** Older events may exist before the first loaded one. */
  hasOlder: boolean;
}

/** The newest page as loaded when a session opens; a full page means there may be more before it. */
export function latestPage(events: TimelineEvent[], limit: number): TimelineWindow {
  return { events, hasOlder: events.length >= limit };
}

/**
 * Prepends an older page. Events not strictly older than what is loaded are dropped: an engine from before
 * 0.4.1 ignores beforeSeq and answers with the first page again, which must neither duplicate nor loop.
 */
export function prependOlder(current: TimelineEvent[], older: TimelineEvent[], limit: number): TimelineWindow {
  const first = current[0]?.seq;
  const fresh = first === undefined ? older : older.filter((item) => item.seq < first);
  return { events: [...fresh, ...current], hasOlder: fresh.length >= limit };
}
