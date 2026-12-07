/** Injectable time source so policy timers and timestamps are deterministic in tests. */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): { cancel(): void };
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout(fn, ms) {
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    return { cancel: () => clearTimeout(handle) };
  },
};

/**
 * A clock that can be set back to when something happened, for replaying events recorded while the engine
 * was down. Used only at start-up, before the API accepts requests, so nothing else reads the replayed time.
 */
export class ReplayClock implements Clock {
  private replaying: number | null = null;

  constructor(private readonly base: Clock) {}

  now(): number {
    return this.replaying ?? this.base.now();
  }

  setTimeout(fn: () => void, ms: number): { cancel(): void } {
    return this.base.setTimeout(fn, ms);
  }

  /** Runs `work` with now() at `at`, never later than the real time. */
  async replayAt<T>(at: number, work: () => Promise<T>): Promise<T> {
    this.replaying = Math.min(at, this.base.now());
    try {
      return await work();
    } finally {
      this.replaying = null;
    }
  }
}
