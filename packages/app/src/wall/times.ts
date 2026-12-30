// When things were saved, for everything by time: where each month begins among the rows, without
// reading every record, and which names stand over the columns.
import { dateLocale } from "@squurl/api/date-locale";
import type { Item, ItemID } from "@squurl/api/types";
import type { Wall } from "./layout.ts";

/** A stretch of days with a name: a month, or a day where all of them are of a few weeks. */
export interface Stretch {
  /** The first of the rows in it. */
  row: number;
  /** Any moment in it. */
  at: Date;
}

/** The most records one question asks for (`items.get`). */
const ASK = 200;
/** A month that is found to within so few rows is found: that is less than one column has. */
const near = (count: number) => Math.max(1, Math.floor(Math.sqrt(count) / 4));

const month = (d: Date) => d.getFullYear() * 12 + d.getMonth();
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Things of so few days are told apart by their days. */
const FEW_DAYS = 45 * 86_400_000;

/**
 * The stretches among `count` rows from the oldest to the newest. `ask` reads when a few rows were
 * saved; null for one that has gone meanwhile.
 */
export async function stretchesOf(
  count: number,
  ask: (rows: readonly number[]) => Promise<readonly (Date | null)[]>,
): Promise<{ by: "day" | "month"; stretches: Stretch[] }> {
  const known = new Map<number, Date>();
  const read = async (rows: Iterable<number>) => {
    const wanted = [...new Set(rows)].filter((r) => r >= 0 && r < count && !known.has(r));
    for (let from = 0; from < wanted.length; from += ASK) {
      const some = wanted.slice(from, from + ASK);
      const got = await ask(some);
      some.forEach((r, i) => {
        const at = got[i];
        if (at) known.set(r, at);
      });
    }
  };
  await read(Array.from({ length: ASK }, (_, i) => Math.round((i * (count - 1)) / (ASK - 1))));
  const rows = () => [...known.keys()].sort((a, b) => a - b);
  const first = rows();
  if (first.length === 0) return { by: "month", stretches: [] };
  const when = (row: number) => known.get(row) as Date;
  const span = when(first.at(-1) as number).getTime() - when(first[0] as number).getTime();
  const by = span < FEW_DAYS ? "day" : "month";
  const of = by === "day" ? day : month;
  // Between two rows of different months another begins. Each round halves what lies between.
  for (let round = 0; round < 18; round++) {
    const at = rows();
    const between = at.flatMap((row, i) => {
      const next = at[i + 1];
      return next !== undefined && next - row > near(count) && of(when(row)) !== of(when(next))
        ? [Math.floor((row + next) / 2)]
        : [];
    });
    const before = known.size;
    await read(between);
    if (known.size === before) break;
  }
  const stretches: Stretch[] = [];
  for (const row of rows()) {
    const last = stretches.at(-1);
    if (!last || of(when(last.row)) !== of(when(row))) stretches.push({ row, at: when(row) });
  }
  return { by, stretches };
}

/** Asks the core when rows were saved. */
export function askWhen(
  idAt: (row: number) => ItemID,
  get: (ids: readonly ItemID[]) => Promise<readonly Item[]>,
) {
  return async (rows: readonly number[]): Promise<(Date | null)[]> => {
    const found = new Map((await get(rows.map(idAt))).map((item) => [item.id, item.addedAt]));
    return rows.map((r) => {
      const at = found.get(idAt(r));
      return at ? new Date(at) : null;
    });
  };
}

/** How many rows were saved before the end of each year, `count` for the last. */
export function yearEnds(stretches: readonly Stretch[], count: number): number[] {
  const ends = stretches.flatMap(({ row, at }, i) =>
    i > 0 && at.getFullYear() !== (stretches[i - 1] as Stretch).at.getFullYear() ? [row] : [],
  );
  return [...ends, count];
}

export interface TimeName {
  words: string;
  /** Where it begins on the wall. */
  x: number;
  /** A year, or the month its days are of: said before the others. */
  first: boolean;
}

/** Between two names, in points. */
const APART = 12;
/** Names of months or days are shown where most of them have the room: a few would be a riddle. */
const MOST = 0.7;

/**
 * The names over the columns: every year where it begins, as far as they fit, and between them the
 * months, or the days, if there is room for nearly all. `wide` measures a name.
 */
export function timeNames(
  wall: Wall,
  { by, stretches }: { by: "day" | "month"; stretches: readonly Stretch[] },
  wide: (words: string, first: boolean) => number,
): TimeName[] {
  const locale = dateLocale();
  const long = new Intl.DateTimeFormat(locale, { month: "long" });
  const short = new Intl.DateTimeFormat(locale, { month: "short" });
  const xOf = (row: number) => wall.columnX[wall.columnOf[row] as number] as number;
  const all = stretches.map(({ row, at }, i) => {
    const last = stretches[i - 1]?.at;
    const newYear = last?.getFullYear() !== at.getFullYear();
    const first = by === "day" ? newYear || last?.getMonth() !== at.getMonth() : newYear;
    const words =
      by === "day"
        ? first
          ? `${long.format(at)} ${at.getDate()}`
          : String(at.getDate())
        : first
          ? String(at.getFullYear())
          : short.format(at);
    return { words, x: xOf(row), first };
  });
  /** Those that stand free of each other and of `taken`, and end on the wall. */
  const fit = (names: readonly TimeName[], taken: readonly TimeName[]) => {
    const out: TimeName[] = [];
    for (const name of names) {
      const end = name.x + wide(name.words, name.first);
      const free = [...taken, ...out].every(
        (o) => name.x >= o.x + wide(o.words, o.first) + APART || end + APART <= o.x,
      );
      if (free && end <= wall.box.w) out.push(name);
    }
    return out;
  };
  const firsts = fit(
    all.filter((n) => n.first),
    [],
  );
  // One that shares its column with a year is that year's beginning, and is not missed.
  const others = all.filter((n) => !n.first && !firsts.some((f) => f.x === n.x));
  const between = fit(others, firsts);
  const names = between.length >= others.length * MOST ? [...firsts, ...between] : firsts;
  return names.sort((a, b) => a.x - b.x);
}
