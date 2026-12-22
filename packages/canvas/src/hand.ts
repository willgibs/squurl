/**
 * An agent's hand: its cursor and name over the board, going from one thing it changed to the
 * next while each finds its place. The board already is what the agent made; only what is seen
 * takes its time, about a second for everything one command did, so a person can keep working.
 */

import { clamp, toScreen, type Viewport } from "./geometry.ts";
import type { Box, NodeID, Point } from "./model.ts";
import { div, svg } from "./stage.ts";

const TOTAL_MS = 900;
const SLOT_MIN = 40;
const SLOT_MAX = 340;
/** The hand comes into view before the first thing moves. */
const LEAD_MS = 160;
/** How long it stays after the last thing, and holds it. */
const LINGER_MS = 2400;
const HOLD_MS = 700;

const NOTHING: ReadonlySet<NodeID> = new Set();

interface Turn {
  id: NodeID;
  at: number;
}

export class AgentHand {
  readonly root = div("sq-board__hand");
  readonly #name = div("sq-board__hand-name");
  #turns: Turn[] = [];
  #slot = SLOT_MAX;
  #at: Point | null = null;
  #last = 0;
  /** The thing it has now. */
  held: NodeID | null = null;

  constructor() {
    this.root.setAttribute("aria-hidden", "true");
    const arrow = svg("svg");
    arrow.setAttribute("viewBox", "0 0 20 22");
    const shape = svg("path");
    // Tip at (2, 2).
    shape.setAttribute("d", "M2 2V18.6L6.3 14.9L9.1 21.2L12.3 19.8L9.5 13.6L15.2 13.2Z");
    arrow.append(shape);
    this.root.append(arrow, this.#name);
  }

  get active(): boolean {
    return this.#at !== null;
  }

  /** It has something to do still, or has the last thing in hand. */
  busy(now: number): boolean {
    const last = this.#turns.at(-1);
    return last !== undefined && now < last.at + HOLD_MS;
  }

  /** What it has let go of only a moment ago is on its way still, and with what it has now. */
  carries(now: number): ReadonlySet<NodeID> {
    const some = this.#turns.filter((t) => t.at <= now && now < t.at + HOLD_MS);
    return some.length === 0 ? NOTHING : new Set(some.map((t) => t.id));
  }

  /** Takes the things in turn; says how long each has to wait for its own. */
  take(name: string, ids: readonly NodeID[], now: number): number[] {
    if (this.#name.textContent !== name) this.#name.textContent = name;
    const last = this.#turns.at(-1);
    const from = Math.max(now + LEAD_MS, last ? last.at + this.#slot : 0);
    this.#slot = clamp(TOTAL_MS / Math.max(1, ids.length), SLOT_MIN, SLOT_MAX);
    const turns = ids.map((id, i) => ({ id, at: from + i * this.#slot }));
    this.#turns = [...this.#turns.filter((t) => t.at + LINGER_MS > now), ...turns];
    this.#last = now;
    return turns.map((t) => t.at - now);
  }

  /** Moves the hand for this frame. */
  draw(now: number, v: Viewport, seen: (id: NodeID) => Box | null, still: boolean): void {
    if (this.#turns.length === 0) {
      this.#at = null;
      this.held = null;
      this.root.removeAttribute("data-shown");
      return;
    }
    // The latest thing whose turn has come; before the first one, the hand is on its way to it.
    let i = this.#turns.findLastIndex((t) => t.at <= now);
    if (still) i = this.#turns.length - 1;
    const turn = this.#turns[Math.max(0, i)] as Turn;
    const over = (this.#turns.at(-1) as Turn).at + LINGER_MS;
    const box = seen(turn.id);
    if (box) {
      const to = { x: box.x + box.w * 0.62, y: box.y + box.h * 0.6 };
      if (!this.#at || still)
        this.#at = still ? to : { x: to.x + 60 / v.zoom, y: to.y + 40 / v.zoom };
      const k = 1 - Math.exp(-Math.min(64, now - this.#last) / Math.min(70, this.#slot / 2.5));
      this.#at = {
        x: this.#at.x + (to.x - this.#at.x) * k,
        y: this.#at.y + (to.y - this.#at.y) * k,
      };
    }
    this.#last = now;
    this.held = i >= 0 && now < turn.at + HOLD_MS ? turn.id : null;
    this.root.toggleAttribute("data-shown", now < over && this.#at !== null);
    if (this.#at) {
      const p = toScreen(v, this.#at);
      this.root.style.transform = `translate(${p.x - 2}px, ${p.y - 2}px)`;
    }
    // A little after it has faded, there is no hand at all.
    if (now > over + 300) {
      this.#turns = [];
      this.#at = null;
    }
  }
}
