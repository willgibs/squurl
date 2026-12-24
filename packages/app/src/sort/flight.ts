// A save on its way from the stage to its row in the rail. What flies is a copy drawn over
// everything, so the stage can show the next save in the same moment and any number may fly at
// once; nothing waits for it.
import type { CollectionID } from "@squurl/api/types";
import { collectionView } from "../shell/views.ts";

/** Where a save goes: a collection's row, the row of one being made, or the Trash's. */
export type Landing = { collection: CollectionID } | "new" | "trash";

/** `--sq-dur-focus-open` and `--sq-ease-travel`, as the stage's own flights. */
const FLIGHT_MS = 280;
const TRAVEL = "cubic-bezier(0.32, 0.72, 0, 1)";
/** `--sq-dur-reduced`: under Reduce Motion the copy fades where it is. */
const REDUCED_MS = 120;
/** How long the row stays marked: the flight, and a moment to see it. */
const MARKED_MS = 440;
/** The copy's longer side as it lands: about the row's mark. */
const LANDED = 20;

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Sends what the stage shows to its row. `picture` is the stage's image. */
export function flyTo(to: Landing, picture: HTMLImageElement | null): void {
  const shell = document.querySelector<HTMLElement>(".sq-shell");
  if (!shell) return;
  const row = rowOf(to);
  if (row) mark(row);
  const from = shown(picture);
  if (!from) return;
  const rect = from.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const copy = copyOf(from, rect);
  shell.append(copy);
  const gone = () => copy.remove();
  if (reduced()) {
    copy.animate([{ opacity: 1 }, { opacity: 0 }], REDUCED_MS).finished.then(gone, gone);
    return;
  }
  const at = landing(to, row);
  const k = LANDED / Math.max(rect.width, rect.height);
  const x = at.x - (rect.x + rect.width / 2);
  const y = at.y - (rect.y + rect.height / 2);
  copy.animate([{}, { transform: `translate(${x}px, ${y}px) scale(${k})` }], {
    duration: FLIGHT_MS,
    easing: TRAVEL,
    fill: "forwards",
  });
  // Whole until it is at its row, then gone into it.
  const fade = copy.animate([{ opacity: 1 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }], {
    duration: FLIGHT_MS,
    fill: "forwards",
  });
  fade.finished.then(gone, gone);
}

/** What the person sees on the stage: the page, the video's frame, or the picture. */
function shown(picture: HTMLImageElement | null): HTMLElement | null {
  const layer = picture?.closest(".sq-morph");
  return (
    layer?.querySelector<HTMLElement>(
      ".sq-focus-page, .sq-focus-file, .sq-focus-media[data-shown]",
    ) ?? picture
  );
}

function copyOf(from: HTMLElement, rect: DOMRect): HTMLElement {
  const box = document.createElement("div");
  box.className = "sq-sort-flight";
  box.setAttribute("aria-hidden", "true");
  box.inert = true;
  Object.assign(box.style, {
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  const copy = from instanceof HTMLImageElement ? pictureOf(from) : drawn(from);
  if (copy) box.append(copy);
  return box;
}

function pictureOf(from: HTMLImageElement): HTMLImageElement {
  const copy = new Image();
  copy.src = from.currentSrc || from.src;
  // On its tile, with the room it has there.
  const { backgroundColor, padding } = getComputedStyle(from);
  Object.assign(copy.style, { backgroundColor, padding, boxSizing: "border-box" });
  copy.decoding = "sync";
  return copy;
}

/** A video's or an animation's frame as a picture of its own; a page as a page. */
function drawn(from: HTMLElement): HTMLElement | null {
  if (from instanceof HTMLVideoElement || from instanceof HTMLCanvasElement) {
    const [w, h] =
      from instanceof HTMLVideoElement
        ? [from.videoWidth, from.videoHeight]
        : [from.width, from.height];
    if (!w || !h) return null;
    const canvas = document.createElement("canvas");
    // Small as it flies: a full frame would hold up the key press.
    const k = Math.min(1, 640 / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    canvas.getContext("2d")?.drawImage(from, 0, 0, canvas.width, canvas.height);
    canvas.style.backgroundColor = from.style.backgroundColor;
    return canvas;
  }
  const copy = from.cloneNode(true) as HTMLElement;
  // A field's words are its value, which a clone leaves behind.
  const fields = from.querySelectorAll("textarea");
  for (const [i, field] of copy.querySelectorAll("textarea").entries()) {
    field.value = fields[i]?.value ?? "";
  }
  for (const el of [copy, ...copy.querySelectorAll("[id]")]) el.removeAttribute("id");
  copy.style.cssText = "position: static; width: 100%; height: 100%; margin: 0; transform: none";
  // The page's type is set on the element it scrolls in.
  const type = from.closest(".sq-focus-page-scroll");
  if (!type) return copy;
  const around = type.cloneNode(false) as HTMLElement;
  around.style.cssText = "position: static; display: block; width: 100%; height: 100%";
  around.dataset.flying = "";
  around.append(copy);
  return around;
}

const rail = () => document.querySelector<HTMLElement>(".sq-shell-rail");

function rowOf(to: Landing): HTMLElement | null {
  if (to === "new") return null;
  const drop = to === "trash" ? "trash" : collectionView(to.collection);
  return rail()?.querySelector<HTMLElement>(`[data-drop="${CSS.escape(drop)}"]`) ?? null;
}

const middle = (r: DOMRect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** The point a save lands on: its row's mark, or as near to it as the rail shows. */
function landing(to: Landing, row: HTMLElement | null): { x: number; y: number } {
  const list = rail()?.querySelector(".sq-shell-rail-list");
  const mark = row?.firstElementChild;
  if (mark && list) {
    const at = middle(mark.getBoundingClientRect());
    // The rail is not scrolled to it: that would move the other rows from under the person.
    if (to !== "trash") {
      const { top, bottom } = list.getBoundingClientRect();
      at.y = Math.min(bottom, Math.max(top, at.y));
    }
    return at;
  }
  const rows = list?.querySelectorAll(".sq-rail-row");
  const last = rows?.[rows.length - 1]?.firstElementChild;
  if (last) {
    // One being made comes under the last row.
    const at = middle(last.getBoundingClientRect());
    return { x: at.x, y: at.y + 32 };
  }
  // No rail: to the button that brings it back.
  const toggle = document.querySelector(".sq-shell-rail-show");
  return toggle ? middle(toggle.getBoundingClientRect()) : { x: 0, y: 0 };
}

const marks = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Marks the row a save goes to, as a drop on it does. */
function mark(row: HTMLElement): void {
  clearTimeout(marks.get(row));
  row.setAttribute("data-drop-target", "");
  marks.set(
    row,
    setTimeout(() => row.removeAttribute("data-drop-target"), MARKED_MS),
  );
}
