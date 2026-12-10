/**
 * What a session asks of its owner after a turn: an open question or card, a finished turn to look at
 * ("İncele"), or nothing once they marked it "Tamamlandı". Also reads the QA result a run reports.
 */
import type { SessionStatus, SessionSummary } from "@hub/protocol";
import type { Tone } from "../ui/kit";
import { ATTENTION, STATUS_LABEL, STATUS_TONE } from "./format";

/** The fields these rules read. `needsReview` is missing from engines before 0.6. */
export type ReviewFields = Pick<SessionSummary, "status"> & { needsReview?: boolean | undefined };

const WORKING: ReadonlySet<SessionStatus> = new Set(["starting", "running"]);

/**
 * Not marked done since its last turn ended. An older engine knows no review: there a waiting session and an
 * error count, as their colours did before.
 */
export function reviewPending(session: ReviewFields): boolean {
  return session.needsReview ?? (ATTENTION.has(session.status) || session.status === "error");
}

/**
 * Something the owner has not dealt with and that is not at work: pinned, counted and kept out of the archive.
 * On an older engine that is a waiting session only, as the list worked before (an error only kept its red).
 */
export function pendingForOwner(session: ReviewFields): boolean {
  return !WORKING.has(session.status) && (session.needsReview ?? ATTENTION.has(session.status));
}

/** Waiting for an answer (a question, a card, a limit, a deferred request) that the owner has not set aside. */
export function waitsForOwner(session: ReviewFields): boolean {
  return ATTENTION.has(session.status) && reviewPending(session);
}

/** A turn ended without a question (an answer, a block, an error) and nobody has looked at it yet. */
export function awaitsReview(session: ReviewFields): boolean {
  return !ATTENTION.has(session.status) && pendingForOwner(session);
}

/** Something to mark done: shows the "Tamamlandı" action. Only engines from 0.6 on can take it. */
export function canMarkDone(session: ReviewFields): boolean {
  return session.needsReview !== undefined && pendingForOwner(session);
}

/**
 * The dot: work pulses green, a waiting question stays the beacon colour, a finished turn to look at is a
 * steady green, and whatever the owner marked done goes grey (a question set aside and a seen error too).
 */
export function sessionTone(session: ReviewFields): Tone {
  if (WORKING.has(session.status)) return STATUS_TONE[session.status];
  if (!reviewPending(session)) return ATTENTION.has(session.status) || session.status === "error" ? "idle" : STATUS_TONE[session.status];
  if (ATTENTION.has(session.status) || session.status === "error") return STATUS_TONE[session.status];
  return "review";
}

/** An error keeps saying so; only a quiet turn to look at reads "İncele". */
export function sessionLabel(session: ReviewFields): string {
  return awaitsReview(session) && session.status !== "error" ? "İncele" : STATUS_LABEL[session.status];
}

export type RunResult = "pass" | "fail" | "blocked" | "skipped";

/** "RESULT: blocked | …" or "RESULT #30853: pass | …" at the start of the last message, as the QA skills write it. */
const RESULT_LINE = /^\s*\**\s*RESULT\b[^:\n|]{0,40}:\s*\**\s*(pass|fail|blocked|skipped)\b/i;

/** The QA result a run reported in its last message, if it reported one. */
export function runResult(lastMessage: string | null): RunResult | null {
  const match = lastMessage ? RESULT_LINE.exec(lastMessage) : null;
  return match?.[1] ? (match[1].toLowerCase() as RunResult) : null;
}
