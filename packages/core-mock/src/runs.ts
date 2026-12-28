// Runs of screenshots (packages/api/README.md, "Runs of screenshots"). The real core takes the same
// steps (native/Sources/SquurlCore/Runs.swift); `conformance/screenshot-names.json` holds names with
// the time each says, which both cores' unit tests read.
import { RUN_GAP_SECONDS, RUN_ITEMS_MAX, SCREENSHOT_NAMES } from "@squurl/api";
import type { ItemRow } from "./store.ts";

const DATE = /(?<!\d)(\d{4})-(\d\d)-(\d\d)(?!\d)/;
const TIME =
  /(上午|下午|오전|오후|午前|午後)?\s?(?<!\d)(\d{1,2})[.:](\d\d)[.:](\d\d)(?!\d)(?:\s?([ap])\.?\s?m(?![a-z]))?/;
const MORNING = new Set(["上午", "오전", "午前", "a"]);

/**
 * When a screenshot was taken, in seconds of the clock on the wall, as its file's name says it; null
 * for the name of anything else. A time with no word that is known for the half of the day is taken as
 * it stands.
 */
export function takenAt(fileName: string | undefined): number | null {
  const name = fileName?.normalize("NFC").replaceAll("\u00ad", "").toLowerCase() ?? "";
  const date = DATE.exec(name);
  if (!date) return null;
  const before = name.slice(0, date.index);
  if (!SCREENSHOT_NAMES.some((called) => before.includes(called))) return null;
  const time = TIME.exec(name.slice(date.index + date[0].length));
  if (!time) return null;
  const [year, month, day] = date.slice(1).map(Number) as [number, number, number];
  const [hour, minute, second] = time.slice(2, 5).map(Number) as [number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const half = time[1] ?? time[5];
  const inDay = half === undefined || hour > 12 ? hour : (hour % 12) + (MORNING.has(half) ? 0 : 12);
  return Date.UTC(year, month - 1, day, inDay, minute, second) / 1000;
}

/** The app a screenshot shows, where its source is a name alone. */
export const appOf = (row: ItemRow): string | undefined =>
  row.sourceUrl === undefined ? row.sourceTitle?.trim() || undefined : undefined;

export interface Run {
  rows: ItemRow[];
  app: string | undefined;
}

export function runsOf(rows: Iterable<ItemRow>): Run[] {
  const byApp = new Map<string | undefined, { row: ItemRow; at: number }[]>();
  for (const row of rows) {
    const at = row.kind === "image" ? takenAt(row.fileName) : null;
    if (at === null) continue;
    const app = appOf(row);
    const shots = byApp.get(app);
    if (shots) shots.push({ row, at });
    else byApp.set(app, [{ row, at }]);
  }
  const runs: (Run & { last: { row: ItemRow; at: number } })[] = [];
  for (const [app, shots] of byApp) {
    shots.sort(inOrder);
    let from = 0;
    for (let i = 1; i <= shots.length; i++) {
      const [last, next] = [shots[i - 1], shots[i]];
      if (!last || (next && next.at - last.at <= RUN_GAP_SECONDS)) continue;
      if (i - from > 1) runs.push({ rows: shots.slice(from, i).map((s) => s.row), app, last });
      from = i;
    }
  }
  runs.sort((a, b) => inOrder(b.last, a.last));
  let items = 0;
  const cut = runs.findIndex((run) => {
    items += run.rows.length;
    return items > RUN_ITEMS_MAX;
  });
  return (cut < 0 ? runs : runs.slice(0, cut)).map(({ rows, app }) => ({ rows, app }));
}

type Shot = { row: ItemRow; at: number };
/** As they were taken; of one second, as they were added. */
function inOrder(a: Shot, b: Shot): number {
  return a.at - b.at || a.row.addedAt - b.row.addedAt || (a.row.id < b.row.id ? -1 : 1);
}
