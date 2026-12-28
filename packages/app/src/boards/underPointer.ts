// A video or an animated picture on an open board plays while the pointer rests on it, as on a card
// of the grid (alive.ts): one at a time, without a sound. What is under the pointer is asked for only
// once the pointer has rested, and nothing at all is loaded before that, however many there are.
import type { NodeID } from "@squurl/api/types";
import { type BoardView, canPlay } from "@squurl/canvas";
import { DRAG_PX, LOOK_MS, PASSING_PX, REST_MS } from "../alive.ts";
import { stillMotion } from "../collections/stillMotion.ts";
import type { BoardDrawing } from "./draw.tsx";

/** Seen smaller than this on its shorter side, in px, it stays still: there is nothing to see. */
const LEAST_PX = 48;

/** Until what it answers is called. */
export function playUnderPointer(view: BoardView, drawing: BoardDrawing): () => void {
  const { root } = view;
  const at = { clientX: Number.NaN, clientY: Number.NaN };
  let press = at;
  let playing: NodeID | null = null;
  let away = false;
  let rests: ReturnType<typeof setTimeout> | undefined;
  let look: ReturnType<typeof setInterval> | undefined;

  const far = (from: typeof at) => Math.hypot(at.clientX - from.clientX, at.clientY - from.clientY);
  /** Nothing is in hand, being changed or shown to someone. */
  const free = () => {
    const { busy, tool, editing, cropping, presenting } = view.state;
    return !busy && tool === "select" && !editing && !cropping && !presenting;
  };
  /** What there is to play under the pointer. */
  const under = (): NodeID | null => {
    const id = free() ? view.thingAt(at) : null;
    const box = id && view.rectOf(id);
    if (!box || Math.min(box.w, box.h) < LEAST_PX) return null;
    const { doc } = view.engine;
    const n = doc.get(id);
    return n && canPlay(doc.itemOf(n)) ? id : null;
  };
  const leave = () => {
    clearTimeout(rests);
    clearInterval(look);
    rests = undefined;
    if (playing) drawing.point(null);
    playing = null;
  };
  const wait = () => {
    const from = { ...at };
    rests = setTimeout(() => {
      rests = undefined;
      if (far(from) > PASSING_PX) return wait();
      // The board goes by under it: nothing is pointed at.
      if (root.dataset.moving !== undefined || stillMotion()) return;
      const id = under();
      if (!id) return;
      playing = id;
      drawing.point(id);
      // It plays on while the board is moved and zoomed, for as long as it stays under the pointer.
      look = setInterval(() => under() === id || leave(), LOOK_MS);
    }, REST_MS);
  };
  /** Of a thing that plays its box alone is asked for; what lies over it, the look finds. */
  const stays = () => {
    const box = playing && view.rectOf(playing);
    if (!box) return false;
    const [x, y] = [at.clientX - box.x, at.clientY - box.y];
    return x >= 0 && y >= 0 && x <= box.w && y <= box.h;
  };

  const onMove = (e: PointerEvent) => {
    if (e.clientX === at.clientX && e.clientY === at.clientY) return;
    at.clientX = e.clientX;
    at.clientY = e.clientY;
    if (e.pointerType === "touch" || away) return;
    if (e.buttons !== 0) {
      if (far(press) > DRAG_PX) leave();
      return;
    }
    if (playing && stays()) return;
    if (playing) leave();
    if (rests === undefined) wait();
  };
  const onDown = (e: PointerEvent) => {
    press = { clientX: e.clientX, clientY: e.clientY };
  };
  const onBlur = () => {
    away = true;
    leave();
  };
  const onFocus = () => {
    away = false;
  };
  const quiet = { capture: true, passive: true };
  root.addEventListener("pointermove", onMove, quiet);
  root.addEventListener("pointerdown", onDown, quiet);
  root.addEventListener("pointerleave", leave);
  root.addEventListener("contextmenu", leave);
  document.addEventListener("visibilitychange", leave);
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  const off = view.subscribe(() => {
    if (playing && !free()) leave();
  });
  return () => {
    leave();
    off();
    root.removeEventListener("pointermove", onMove, quiet);
    root.removeEventListener("pointerdown", onDown, quiet);
    root.removeEventListener("pointerleave", leave);
    root.removeEventListener("contextmenu", leave);
    document.removeEventListener("visibilitychange", leave);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("focus", onFocus);
  };
}
