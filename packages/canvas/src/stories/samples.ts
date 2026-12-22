/** The workbench's museum pictures as items of a board (brand/PROVENANCE.md has them all). */

import manifest from "../../../../apps/workbench/museum/manifest.json";
import type { BoardItem, ItemID } from "../model.ts";

interface Sample {
  id: string;
  title: string;
  width: number;
  height: number;
  theme: string;
  palette: { color: string }[];
}

export const SAMPLES = manifest.pictures as unknown as Sample[];
const byID = new Map(SAMPLES.map((s) => [s.id, s]));

/** `met-1~7` is an item of its own that shows the picture `met-1`, asked for by its own address. */
const pictureOf = (id: string) => id.split("~")[0] as string;

export function sample(id: string): Sample {
  const s = byID.get(pictureOf(id));
  if (!s) throw new Error(`no sample picture ${id}`);
  return s;
}
export const ratio = (id: string) => sample(id).width / sample(id).height;

export function itemOf(id: string): BoardItem {
  const s = sample(id);
  const color = Number.parseInt((s.palette[0]?.color ?? "#888888").slice(1), 16);
  return { id: id as ItemID, kind: "image", width: s.width, height: s.height, color };
}

/** The grid's rendition is 480 px wide; the full one 1,400 on its longer side. */
export function srcOf(item: BoardItem, pixels: number): string | null {
  const id = pictureOf(item.id);
  const own = id === item.id ? "" : `?${item.id.slice(id.length + 1)}`;
  return byID.has(id) ? `/samples/${pixels <= 512 ? "grid" : "full"}/${id}.webp${own}` : null;
}
export const titleOf = (item: BoardItem): string | undefined => byID.get(pictureOf(item.id))?.title;
