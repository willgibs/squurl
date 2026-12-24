import type { Clock } from "./reading.ts";

/**
 * What others do to a library comes in runs: files are read several times a second, an agent works
 * through hundreds of saves. A view whose answer that can change is read again at once, and then no
 * sooner than this after the last read has ended: the read at the end of the wait shows the final
 * state. A read that takes long (a large library) is waited for ten times as long, so that it keeps
 * the core busy a tenth of the time, but never longer than the most: what shows would look stuck.
 */
export const CALM_MS = 1000;
export const CALM_MOST_MS = 3000;

/** The pace at which something is read again while others change it. */
export class Calm {
  private endedAt = Number.NEGATIVE_INFINITY;
  private took = 0;
  private reading = 0;
  private due: (() => void) | null = null;

  constructor(
    private readonly clock: Clock,
    private readonly read: () => void,
  ) {}

  /** Reads now, but not before `least`, or once it is calm: one read for all who ask until then. */
  ask(least = 0): void {
    if (this.due) return;
    const now = this.clock.now();
    const calm = Math.min(Math.max(CALM_MS, 10 * this.took), CALM_MOST_MS);
    this.soon(Math.max(least, (this.reading > 0 ? now : this.endedAt) + calm - now));
  }

  /** Reads in `ms`, however lately it was read; asked for again meanwhile, it waits anew. */
  soon(ms: number): void {
    this.stop();
    if (ms <= 0) this.read();
    else {
      this.due = this.clock.after(ms, () => {
        this.due = null;
        this.read();
      });
    }
  }

  /** A read begins, whoever wanted it: it answers all who asked before. Call the answer at its end. */
  begin(): () => void {
    this.stop();
    const from = this.clock.now();
    this.reading++;
    return () => {
      this.reading--;
      this.endedAt = this.clock.now();
      this.took = this.endedAt - from;
    };
  }

  /** Forgets what is due. */
  stop(): void {
    this.due?.();
    this.due = null;
  }
}
