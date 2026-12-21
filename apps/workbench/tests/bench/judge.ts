// The budgets for how fast the interface answers each common action (docs/plan.md section 7),
// and the judgement `just bench clicks` prints. Kept apart from the spec so that it is tested
// without a browser (judge.test.ts).

/** Each action, what the table calls it, and its budget in ms from the input to the frame drawn
 * with the answer. 100 ms is where an answer stops feeling instant. */
export const BUDGETS = {
  focusOpen: { label: "open an item in the focused view (double-click)", ms: 50 },
  focusNext: { label: "next item in the focused view (→)", ms: 50 },
  focusClose: { label: "close the focused view (Escape)", ms: 50 },
  cardMenu: { label: "open a card's menu (right-click)", ms: 50 },
  paletteOpen: { label: "open the palette (Cmd+K)", ms: 50 },
  paletteLetter: { label: "a letter typed in the palette shows", ms: 50 },
  // 120 ms of it is the palette's wait for typing to pause (packages/data palette.ts), by design.
  paletteWord: { label: "the palette lists saves for a word (last key)", ms: 250 },
  collection: { label: "switch collection (rail)", ms: 50 },
  inspector: { label: "bring the Inspector over (Cmd+I, narrow window)", ms: 50 },
  selectRange: { label: "select many cards (shift-click)", ms: 50 },
  settings: { label: "open Settings (Cmd+,)", ms: 50 },
} as const satisfies Record<string, { label: string; ms: number }>;

export type ActionName = keyof typeof BUDGETS;

export interface Row {
  name: ActionName;
  label: string;
  samples: number[];
  median: number;
  p90: number;
  max: number;
  budget: number;
  /** The median is over the budget, or nothing was measured. */
  missed: boolean;
}

export interface Verdict {
  rows: Row[];
  /** "pass", "fail" (a budget missed), or "busy" (the Mac was too busy to judge: never fails). */
  outcome: "pass" | "fail" | "busy";
  /** The table and the closing sentence, as printed. */
  text: string;
}

/** The value at quantile `p` of sorted samples (nearest rank below). */
export function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number;
}

function row(name: ActionName, samples: readonly number[]): Row {
  const s = samples.filter(Number.isFinite).sort((a, b) => a - b);
  const median =
    s.length === 0
      ? Number.NaN
      : s.length % 2
        ? (s[(s.length - 1) / 2] as number)
        : ((s[s.length / 2 - 1] as number) + (s[s.length / 2] as number)) / 2;
  const { label, ms } = BUDGETS[name];
  return {
    name,
    label,
    samples: [...samples],
    median,
    p90: quantile(s, 0.9),
    max: s.at(-1) ?? Number.NaN,
    budget: ms,
    missed: !(median <= ms),
  };
}

const num = (n: number, width: number) => (Number.isFinite(n) ? n.toFixed(1) : "-").padStart(width);

/**
 * Judges each action's median against its budget. The Mac is too busy to judge, as `just bench`
 * says, when the one-minute load before or after the run is above the number of cores: the
 * table still prints, and nothing fails. `report` prints the same and never fails.
 */
export function judge(input: {
  samples: Partial<Record<ActionName, readonly number[]>>;
  load: { before: number; after: number };
  cores: number;
  report?: boolean;
  heading: string;
}): Verdict {
  const rows = (Object.keys(BUDGETS) as ActionName[]).map((n) => row(n, input.samples[n] ?? []));
  const width = Math.max(...rows.map((r) => r.label.length));
  const lines = [
    input.heading,
    `${"action".padEnd(width)}  median     p90     max  budget`,
    ...rows.map(
      (r) =>
        `${r.label.padEnd(width)}  ${num(r.median, 6)}  ${num(r.p90, 6)}  ${num(r.max, 6)}  ${String(r.budget).padStart(6)}  ${r.missed ? "MISSED" : "ok"}`,
    ),
    `load ${input.load.before.toFixed(2)} before and ${input.load.after.toFixed(2)} after, ${input.cores} cores`,
  ];
  const busy = Math.max(input.load.before, input.load.after) > input.cores;
  const missed = rows.filter((r) => r.missed);
  let outcome: Verdict["outcome"];
  if (busy) {
    outcome = "busy";
    lines.push(
      `This Mac is too busy to judge (load above ${input.cores} cores): these numbers do not count. Run it again when the other jobs have ended.`,
    );
  } else if (missed.length > 0) {
    outcome = input.report ? "pass" : "fail";
    lines.push(
      `${input.report ? "report: " : "FAIL "}over budget or not measured: ${missed.map((r) => r.label).join("; ")}`,
    );
  } else {
    outcome = "pass";
    lines.push("Every action answered within its budget.");
  }
  return { rows, outcome, text: lines.join("\n") };
}
