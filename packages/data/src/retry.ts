import { REFRESH_RETRY_MOST_MS, REFRESH_RETRY_MS } from "./query.ts";
import type { Clock } from "./reading.ts";

/** How long a read that failed waits for its next try, after `failures` others that failed. */
export const retryWait = (failures: number): number =>
  Math.min(REFRESH_RETRY_MS * 2 ** failures, REFRESH_RETRY_MOST_MS);

/** Tries again what a failed read owes, ever more rarely, until one comes through. */
export class Retry {
  private due: (() => void) | null = null;
  private failures = 0;

  constructor(
    private readonly clock: Clock,
    private readonly again: () => void,
  ) {}

  /** A read failed. */
  later(): void {
    this.due ??= this.clock.after(retryWait(this.failures++), () => {
      this.due = null;
      this.again();
    });
  }

  /** One came through: the next failure is the first again. */
  done(): void {
    this.failures = 0;
  }

  /** Forgets the try that is due: a read is on its way, or nobody waits any more. */
  stop(): void {
    this.due?.();
    this.due = null;
  }
}
