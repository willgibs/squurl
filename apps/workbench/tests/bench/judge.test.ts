import { expect, test } from "vitest";
import { type ActionName, BUDGETS, judge, quantile } from "./judge.ts";

const names = Object.keys(BUDGETS) as ActionName[];
const all = (ms: (name: ActionName) => number[]) =>
  Object.fromEntries(names.map((n) => [n, ms(n)])) as Record<ActionName, number[]>;
const quiet = { load: { before: 2, after: 3 }, cores: 14, heading: "clicks" };

test("every action within its budget passes and prints each against its budget", () => {
  const v = judge({ ...quiet, samples: all((n) => [BUDGETS[n].ms / 4, BUDGETS[n].ms / 2, 1]) });
  expect(v.outcome).toBe("pass");
  for (const n of names) expect(v.text).toContain(BUDGETS[n].label);
  expect(v.text).toContain("Every action answered within its budget.");
});

test("a median over the budget fails and names the action; a single slow sample does not", () => {
  const slow = judge({
    ...quiet,
    samples: all((n) => (n === "cardMenu" ? [210, 205, 9, 220, 230] : [5, 5, 300])),
  });
  expect(slow.outcome).toBe("fail");
  expect(slow.rows.filter((r) => r.missed).map((r) => r.name)).toEqual(["cardMenu"]);
  expect(slow.text).toContain(`FAIL over budget or not measured: ${BUDGETS.cardMenu.label}`);
});

test("an action with no samples is not measured, and that fails", () => {
  const { cardMenu: _, ...rest } = all(() => [5]);
  const v = judge({ ...quiet, samples: rest });
  expect(v.outcome).toBe("fail");
  expect(v.rows.find((r) => r.name === "cardMenu")?.missed).toBe(true);
});

test("a busy Mac (load above the cores, before or after) cannot be judged and never fails", () => {
  for (const load of [
    { before: 15, after: 3 },
    { before: 3, after: 14.5 },
  ]) {
    const v = judge({ ...quiet, load, samples: all(() => [500]) });
    expect(v.outcome).toBe("busy");
    expect(v.text).toContain("too busy to judge");
  }
});

test("report prints a missed budget and does not fail", () => {
  const v = judge({ ...quiet, report: true, samples: all(() => [500]) });
  expect(v.outcome).toBe("pass");
  expect(v.text).toContain("report: over budget");
});

test("quantile takes the nearest rank below", () => {
  expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(10);
  expect(quantile([1, 2, 3], 0.5)).toBe(2);
  expect(quantile([], 0.5)).toBeNaN();
});
