/** Which sessions the list files under "Arşiv": a view only, nothing is deleted or changed on the engine. */
import type { SessionSummary } from "@hub/protocol";
import { ATTENTION } from "./format";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Quiet for longer than `archiveAfterDays`. A session the hub still runs or one waiting for the owner never is:
 * whatever someone may act on stays in the main list however old it is.
 */
export function isArchived(session: Pick<SessionSummary, "live" | "status" | "lastActivityAt">, now: number, archiveAfterDays: number): boolean {
  if (session.live || ATTENTION.has(session.status)) return false;
  return now - session.lastActivityAt > archiveAfterDays * DAY_MS;
}
