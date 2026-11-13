// The morph contract both implementations satisfy, plus shared geometry.
import type { GridController } from './controller';
import { indexOfId } from './layout';

export interface Morph {
  open(id: number): void;
  close(): void;
  /** Move to another item while open (focused-view arrow keys). */
  go(id: number): void;
  readonly openId: number;
  readonly busy: boolean;
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Full-window fitted rect for an item, keeping its aspect ratio. */
export function targetRect(ctl: GridController, id: number): Rect {
  const i = indexOfId(ctl.layout, id);
  const aw = ctl.layout.rects[i * 4 + 2];
  const ah = ctl.layout.rects[i * 4 + 3];
  const M = 40;
  const W = window.innerWidth - M * 2;
  const H = window.innerHeight - M * 2;
  const s = Math.min(W / aw, H / ah);
  const w = Math.round(aw * s);
  const h = Math.round(ah * s);
  return { x: Math.round((window.innerWidth - w) / 2), y: Math.round((window.innerHeight - h) / 2), w, h };
}

/** Ensure a card is inside the scroller's viewport (used before a close morph). */
export function revealCard(ctl: GridController, id: number): void {
  const i = indexOfId(ctl.layout, id);
  if (i < 0) return;
  ctl.scrollIntoView(i, false);
}
