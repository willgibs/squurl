/** The sample library's museum pictures as items of a board (brand/PROVENANCE.md has them all). */

import manifest from "../../../../brand/samples/manifest.json";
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

export function sample(id: string): Sample {
  const s = byID.get(id);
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
export const srcOf = (item: BoardItem, pixels: number): string | null =>
  byID.has(item.id) ? `/samples/${pixels <= 512 ? "grid" : "full"}/${item.id}.webp` : null;
export const titleOf = (item: BoardItem): string | undefined => byID.get(item.id)?.title;
