// How long each thing stands while Play goes on, and the clock that counts it. All in ms and px.

import type { Pace } from "../views.ts";

interface Rule {
  /** A picture stands so long, and so does anything else at the least. */
  picture: number;
  /** Letters read in a second. */
  letters: number;
  /** How much of the window's height a tall page goes by in a second. */
  goes: number;
  /** It stays so long at its top, and at its foot. */
  rests: number;
  /** The longest a page takes: one that is longer goes by faster. */
  longest: number;
  /** How long one takes to give way to the next. */
  change: number;
}

const RULES: Record<Pace, Rule> = {
  slow: { picture: 16_000, letters: 11, goes: 0.05, rests: 3200, longest: 180_000, change: 3000 },
  calm: { picture: 9000, letters: 15, goes: 0.08, rests: 2200, longest: 100_000, change: 2400 },
  brisk: { picture: 4500, letters: 22, goes: 0.15, rests: 1200, longest: 50_000, change: 1500 },
};

export const changeOf = (pace: Pace): number => RULES[pace].change;
export const pictureTime = (pace: Pace): number => RULES[pace].picture;

/** How long somebody takes to read so many letters. */
export const readingTime = (pace: Pace, letters: number): number =>
  Math.max(RULES[pace].picture, RULES[pace].change + (letters / RULES[pace].letters) * 1000);

export interface Travel {
  /** From the page's top to its foot and the rests at both. */
  total: number;
  rests: number;
}

/** The way of a page `px` longer than the window, which is `view` high. */
export function travelOf(pace: Pace, px: number, view: number): Travel {
  const { goes, rests, longest, picture } = RULES[pace];
  const total = 2 * rests + (px / (view * goes)) * 1000;
  return { total: Math.min(longest, Math.max(picture, total)), rests };
}

const STEPS = 60;

/**
 * The easing of that way: it rests, sets out softly, goes at one pace, and comes to rest at the foot.
 */
export function travelEasing({ total, rests }: Travel): string {
  const going = total - 2 * rests;
  // As long as this it gathers pace, and as long it loses it.
  const soft = Math.min(1500, going / 2);
  const cruise = 1 / (going - soft);
  const part = (t: number): number => {
    const at = Math.min(going, Math.max(0, t - rests));
    if (at < soft) return (cruise * at * at) / (2 * soft);
    if (at > going - soft) return 1 - (cruise * (going - at) ** 2) / (2 * soft);
    return cruise * (at - soft / 2);
  };
  const stops = Array.from({ length: STEPS + 1 }, (_, i) => part((i / STEPS) * total).toFixed(4));
  return `linear(${stops.join(", ")})`;
}

/** A video plays once through; a short one goes round until a picture's time is over. */
export const playsAgain = (pace: Pace, played: number): boolean => played < RULES[pace].picture;

/** Counts how long something has stood. It can be stopped, and can be given another length midway. */
export class Clock {
  private done = 0;
  private since: number | null = null;

  constructor(
    private total: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** So much of its time is over, 0 to 1. */
  get part(): number {
    const { total, since } = this;
    const done = this.done + (since === null ? 0 : this.now() - since);
    return total > 0 ? Math.min(1, done / total) : 1;
  }

  get left(): number {
    return (1 - this.part) * this.total;
  }

  go(): void {
    this.since ??= this.now();
  }

  stop(): void {
    this.done = this.part * this.total;
    this.since = null;
  }

  /** As much of the new time is over as was of the old. */
  last(total: number): void {
    const { part, since } = this;
    this.total = total;
    this.done = part * total;
    this.since = since === null ? null : this.now();
  }
}
