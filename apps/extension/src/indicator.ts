// Decides what the toolbar button shows when several saves and status checks overlap.
// Independent of Chrome: `set` writes the badge and title.
import { badgeFor, CHECK, PROBLEM, SAVING, type State, TITLES } from "./state.ts";

/** How long the check mark stays after a save. */
export const CHECK_MS = 2000;

/** How long a save may go unanswered before the badge says it is still saving. */
export const SAVING_AFTER_MS = 3000;

export type SetBadge = (text: string, title: string) => Promise<void>;

/**
 * Each save or status check takes a ticket when it starts. Results can arrive in any order:
 * - a problem always shows, so a failed save is never hidden by another save's success;
 * - anything else shows only if it started after the problem on display, so a later save or
 *   status check (a click on the button) clears it;
 * - the check mark returns to rest after CHECK_MS unless something else was shown meanwhile;
 * - a save with no answer after SAVING_AFTER_MS shows "…", unless a later one already showed;
 * - a problem on display goes back to rest when the popup opens (`acknowledge`).
 * The badge itself is browser state and outlives the service worker; the check mark's timer does
 * not, so a worker that starts and finds a check mark clears it (`clearStaleCheck`).
 */
export class Indicator {
  #tickets = 0;
  #problemTicket = 0;
  #shown = 0;
  #lastShownTicket = 0;
  readonly #saving = new Map<number, ReturnType<typeof setTimeout>>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #set: SetBadge;

  constructor(set: SetBadge) {
    this.#set = set;
  }

  /** `save` is true for a save, which shows "…" if it goes unanswered; false for a status check. */
  begin(save = false): number {
    this.#tickets += 1;
    const ticket = this.#tickets;
    if (save) {
      this.#saving.set(
        ticket,
        setTimeout(() => void this.#stillSaving(ticket), SAVING_AFTER_MS),
      );
    }
    return ticket;
  }

  async #stillSaving(ticket: number): Promise<void> {
    if (!this.#saving.delete(ticket)) return;
    if (ticket < this.#problemTicket || ticket < this.#lastShownTicket) return;
    this.#lastShownTicket = ticket;
    this.#shown += 1;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    await this.#set(SAVING, TITLES.saving).catch(() => undefined);
  }

  /** A page is being read from top to bottom, which the badge says at once. */
  async reading(ticket: number): Promise<void> {
    if (!this.#saving.has(ticket)) return;
    clearTimeout(this.#saving.get(ticket));
    this.#saving.delete(ticket);
    this.#lastShownTicket = Math.max(this.#lastShownTicket, ticket);
    this.#shown += 1;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    await this.#set(SAVING, TITLES.reading).catch(() => undefined);
  }

  async show(ticket: number, state: State): Promise<void> {
    clearTimeout(this.#saving.get(ticket));
    this.#saving.delete(ticket);
    if (state.kind === "problem") {
      this.#problemTicket = Math.max(this.#problemTicket, ticket);
    } else if (ticket < this.#problemTicket) {
      return;
    }
    this.#shown += 1;
    this.#lastShownTicket = Math.max(this.#lastShownTicket, ticket);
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

  /**
   * Called when the worker starts: a check mark or "…" left by a stopped worker goes back to rest
   * (a stopped worker's save will never answer).
   */
  async clearStaleCheck(currentText: string): Promise<void> {
    if ((currentText === CHECK || currentText === SAVING) && this.#shown === 0) await this.#rest();
  }

  /** The popup opened: a problem on display has been explained, so the badge goes back to rest. */
  async acknowledge(currentText: string): Promise<void> {
    if (currentText === PROBLEM) await this.#rest();
  }

  async #rest(): Promise<void> {
    this.#shown += 1;
    const badge = badgeFor({ kind: "idle" });
    await this.#set(badge.text, badge.title).catch(() => undefined);
  }
}
