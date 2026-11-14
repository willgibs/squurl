// Decides what the toolbar button shows when several saves and status checks overlap.
// Independent of Chrome: `set` writes the badge and title.
import { badgeFor, CHECK, type State } from "./state.ts";

/** How long the check mark stays after a save. */
export const CHECK_MS = 2000;

export type SetBadge = (text: string, title: string) => Promise<void>;

/**
 * Each save or status check takes a ticket when it starts. Results can arrive in any order:
 * - a problem always shows, so a failed save is never hidden by another save's success;
 * - anything else shows only if it started after the problem on display, so a later save or
 *   status check (a click on the button) clears it;
 * - the check mark returns to rest after CHECK_MS unless something else was shown meanwhile.
 * The badge itself is browser state and outlives the service worker; the check mark's timer does
 * not, so a worker that starts and finds a check mark clears it (`clearStaleCheck`).
 */
export class Indicator {
  #tickets = 0;
  #problemTicket = 0;
  #shown = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #set: SetBadge;

  constructor(set: SetBadge) {
    this.#set = set;
  }

  begin(): number {
    this.#tickets += 1;
    return this.#tickets;
  }

  async show(ticket: number, state: State): Promise<void> {
    if (state.kind === "problem") {
      this.#problemTicket = Math.max(this.#problemTicket, ticket);
    } else if (ticket < this.#problemTicket) {
      return;
    }
    this.#shown += 1;
    const shown = this.#shown;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const badge = badgeFor(state);
    if (state.kind === "saved") {
      this.#timer = setTimeout(() => {
        if (this.#shown === shown) void this.#rest();
      }, CHECK_MS);
    }
    await this.#set(badge.text, badge.title);
  }

  /** Called when the worker starts: a check mark left by a stopped worker goes back to rest. */
  async clearStaleCheck(currentText: string): Promise<void> {
    if (currentText === CHECK && this.#shown === 0) await this.#rest();
  }

  async #rest(): Promise<void> {
    this.#shown += 1;
    const badge = badgeFor({ kind: "idle" });
    await this.#set(badge.text, badge.title).catch(() => undefined);
  }
}
