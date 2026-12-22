// What Rediscover keeps between visits, and how it is read back. Apart from the rule because the
// app's table of preferences reads it on the first frame, and the rule is loaded with its page.
import type { ItemID } from "@squurl/api/types";
import type { Why } from "./chain.ts";
import { type Day, isDay } from "./conditions.ts";

/** Saves remembered as met: two months of a set a day, within a preference's 16 KB. */
export const MET_KEPT = 420;
/** New pictures remembered as the start of a set, so each starts one set only. */
export const STARTS_KEPT = 20;

/** One save of a set. */
export interface KeptSave {
  id: ItemID;
  why: Why | null;
}

/** Everything Rediscover keeps between visits, as plain JSON. */
export interface RediscoverKept {
  /** The day the set is for, by the person's calendar; "" before the first. */
  day: Day;
  /** How many it holds once whole. */
  of: number;
  /** The place in `set` of the one on the stage; past the last one, the end. */
  at: number;
  set: KeptSave[];
  /** New pictures that started a set, the latest first. */
  starts: ItemID[];
  /** What was met on which day, the latest day first. */
  met: [day: Day, ids: ItemID[]][];
}

const isId = (v: unknown): v is ItemID => typeof v === "string" && /^itm_[0-9A-Z]{26}$/.test(v);
const ids = (v: unknown): ItemID[] => (Array.isArray(v) ? v.filter(isId) : []);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const fields = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
const whole = (v: unknown): number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0;

function readWhy(v: unknown): Why | null {
  const { by, to, years } = fields(v);
  if (by === "date" && whole(years) > 0) return { by, years: whole(years) };
  if ((by === "new" || by === "look" || by === "week") && isId(to)) return { by, to };
  return null;
}

/** A stored value as Rediscover uses it. A part that cannot be read is dropped, the rest is kept. */
export function readKept(value: unknown): RediscoverKept {
  const v = fields(value);
  const set = list(v.set).flatMap((s): KeptSave[] => {
    const { id, why } = fields(s);
    return isId(id) ? [{ id, why: readWhy(why) }] : [];
  });
  return {
    day: typeof v.day === "string" && isDay(v.day) ? v.day : "",
    of: whole(v.of),
    at: Math.min(whole(v.at), set.length),
    set,
    starts: ids(v.starts).slice(0, STARTS_KEPT),
    met: list(v.met).flatMap((m): [Day, ItemID[]][] =>
      Array.isArray(m) && typeof m[0] === "string" && isDay(m[0]) ? [[m[0], ids(m[1])]] : [],
    ),
  };
}
