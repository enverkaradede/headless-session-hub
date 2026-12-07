/**
 * Hook events hubctl kept on disk because no engine was running (the app closed, restarting or being
 * updated). Replayed once at start-up, before the API listens, so live hooks never overtake older ones.
 * The file format is written by hubctl (crates/hubctl/src/spool.rs).
 */
import { readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ReplayClock } from "../clock.ts";
import { HookEnvelope, type CompatLayer } from "./compat.ts";

/** Directory under the data directory; hubctl writes to the same path. */
export const HOOK_SPOOL_DIR = "hook-spool";
/** hubctl caps a hook payload at 4 MiB; anything far larger was not written by it. */
const MAX_SPOOLED_FILE_BYTES = 8 * 1024 * 1024;
const SPOOLED_EXTENSION = ".json";

const SpooledHook = z.object({
  version: z.literal(1),
  occurredAt: z.number().int().nonnegative(),
  envelope: HookEnvelope,
});

export interface DrainResult {
  replayed: number;
  skipped: number;
}

interface DrainLog {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
}

async function readSpooled(file: string): Promise<z.infer<typeof SpooledHook> | string> {
  if ((await stat(file)).size > MAX_SPOOLED_FILE_BYTES) return "too large";
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return "not JSON";
  }
  const entry = SpooledHook.safeParse(parsed);
  if (!entry.success) return "unknown format";
  // Claude Code needed that answer when it asked; in -p mode it was denied. Replaying would show a card nobody can act on.
  if (entry.data.envelope.event === "PermissionRequest") return "permission request";
  return entry.data;
}

/**
 * The kept event files in the order they happened. Their names start with a fixed-width timestamp, so a
 * plain sort is chronological; the directory listing itself has no order on every file system.
 */
export function replayOrder(names: readonly string[]): string[] {
  return names.filter((name) => name.endsWith(SPOOLED_EXTENSION)).sort();
}

/** Replays every kept event in the order it happened, at the time it happened, and removes the files. */
export async function drainHookSpool(dir: string, compat: CompatLayer, clock: ReplayClock, log: DrainLog): Promise<DrainResult> {
  let names: string[];
  try {
    names = replayOrder(await readdir(dir));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") log.warn("hook spool unreadable", { err });
    return { replayed: 0, skipped: 0 };
  }
  const result: DrainResult = { replayed: 0, skipped: 0 };
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const entry = await readSpooled(file);
      if (typeof entry === "string") {
        result.skipped += 1;
        log.warn("hook spool entry skipped", { file: name, reason: entry });
        continue;
      }
      await clock.replayAt(entry.occurredAt, () => compat.handle(entry.envelope, new AbortController().signal));
      result.replayed += 1;
    } catch (err) {
      result.skipped += 1;
      log.warn("hook spool entry failed", { file: name, err });
    } finally {
      // Always removed: an entry that fails once would fail on every start and block the ones after it.
      await rm(file, { force: true });
    }
  }
  return result;
}
