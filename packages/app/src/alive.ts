// A video or an animated picture on a card: the small sign that it moves, and its playing in its
// place while the pointer rests on it. A card takes part by its `data-plays` (plays.ts), wherever
// it stands; this listens on the page for all of them. Nothing is asked for and nothing decoded
// until the pointer rests, but the small still whose corner decides the sign's ink.

import { type Ink, inkOver } from "@squurl/canvas/ink";
import { stillMotion } from "./collections/stillMotion.ts";

/** How long the pointer rests before a card plays. */
export const REST_MS = 280;
/** Moved further than this in that time, it is only passing. */
export const PASSING_PX = 48;
/** A press that moves so far is a drag (the grid's own measure). */
export const DRAG_PX = 4;
/** How long the still takes to come back (alive.css). */
const LEAVE_MS = 240;
/** A video that has played for so long shows, also when no frame of it was reported. */
const SURELY_MS = 200;
/** How often a card that plays is looked for under the pointer. */
export const LOOK_MS = 250;

const CARD = "[data-plays]";

interface Point {
  x: number;
  y: number;
}

interface Playing {
  card: HTMLElement;
  src: string;
  media: HTMLVideoElement | HTMLImageElement;
  /** Its first frame has been drawn, and it covers the still. */
  shown: boolean;
  look: ReturnType<typeof setInterval>;
}

function read(card: HTMLElement): { small: string; src: string; mime: string } {
  const [small = "", src = "", ...mime] = (card.dataset.plays ?? "").split(" ");
  return { small, src, mime: mime.join(" ") };
}

const stillOf = (card: HTMLElement) => card.querySelector<HTMLImageElement>(":scope > img");
const isThere = (still: HTMLImageElement | null) => !!still?.complete && still.naturalWidth > 0;

// ------------------------------------------------------------------ playing

let playing: Playing | null = null;
/** Ends at once the one whose still is coming back. */
let gone: (() => void) | null = null;

export function release(media: HTMLVideoElement | HTMLImageElement): void {
  media.remove();
  if (media instanceof HTMLImageElement) return;
  // Frees the decoder and stops the loading.
  media.pause();
  media.removeAttribute("src");
  media.load();
}

function stop(): void {
  const was = playing;
  if (!was) return;
  playing = null;
  clearInterval(was.look);
  delete was.card.dataset.alive;
  if (!was.shown) {
    release(was.media);
    return;
  }
  delete was.media.dataset.shown;
  gone?.();
  const over = () => {
    clearTimeout(timer);
    gone = null;
    release(was.media);
  };
  const timer = setTimeout(over, LEAVE_MS);
  gone = over;
}

function play(card: HTMLElement, at: Point): void {
  const still = stillOf(card);
  const { src, mime } = read(card);
  const under = () => card.contains(document.elementFromPoint(at.x, at.y));
  if (!src || !still || !isThere(still) || stillMotion() || !under()) return;
  gone?.();
  const media = mime.startsWith("video/") ? document.createElement("video") : new Image();
  // The focused view goes on with it, where a color is picked from its frames (PickColor.tsx).
  if (media instanceof HTMLVideoElement) media.crossOrigin = "anonymous";
  media.className = "sq-alive";
  media.style.scale = still.style.scale;
  media.setAttribute("aria-hidden", "true");
  // Whatever comes over the card, or takes it away, ends it.
  const look = setInterval(() => under() || stop(), LOOK_MS);
  const mine: Playing = { card, src, media, shown: false, look };
  playing = mine;
  const on = () => playing === mine;
  // A file that is gone, or one the Mac cannot play, stays the still it is.
  const failed = () => {
    if (on()) stop();
  };
  const show = () => {
    if (!on()) return;
    mine.shown = true;
    media.dataset.shown = "";
    card.dataset.alive = "";
  };
  media.addEventListener("error", failed);
  if (media instanceof HTMLVideoElement) {
    if (media.canPlayType(mime) === "") failed();
    else {
      still.after(media);
      startVideo(media, src, on, show, failed);
    }
  } else startPicture(media, src, () => still.after(media), on, show, failed);
}

/** Shows an animated picture from its start, once it can be drawn. */
export function startPicture(
  img: HTMLImageElement,
  src: string,
  put: () => void,
  on: () => boolean,
  show: () => void,
  failed: () => void,
): void {
  img.draggable = false;
  img.src = src;
  img.decode().then(() => {
    if (!on()) return;
    put();
    // Drawn once unseen, or it would come without its fade.
    requestAnimationFrame(() => requestAnimationFrame(show));
  }, failed);
}

/** Plays a video without a sound, over and over, from about the moment its still shows. */
export function startVideo(
  v: HTMLVideoElement,
  src: string,
  on: () => boolean,
  show: () => void,
  failed: () => void,
): void {
  v.muted = true;
  v.loop = true;
  v.playsInline = true;
  v.disablePictureInPicture = true;
  v.disableRemotePlayback = true;
  v.preload = "metadata";
  const go = () => {
    if (!on()) return;
    v.requestVideoFrameCallback(show);
    // That tells of the next new frame, which a recording of a still screen may not have for
    // seconds, and WebKit may then leave out. The one it plays from is there since the seek, or
    // else the still is seen through it until one is.
    v.addEventListener("playing", () => setTimeout(show, SURELY_MS), { once: true });
    v.play().catch(failed);
  };
  const known = () => {
    if (!on()) return;
    // The still is the key frame nearest to this moment (the core's `Rendering.videoFrame`), and
    // a fast seek lands on the same one, or now and then on the one before: what plays goes on
    // from what is seen.
    const moment = Math.min(1, v.duration * 0.1);
    if (!v.fastSeek || !(moment > 0)) return go();
    v.addEventListener("seeked", go, { once: true });
    v.fastSeek(moment);
  };
  v.addEventListener("loadedmetadata", known, { once: true });
  v.src = src;
}

/**
 * The file an address is of. The version in it (`withVersion` in shell/media.ts) goes up with every
 * preview made of an item, which for one just saved is while it plays.
 */
export const fileAt = (src: string): string => src.replace(/[?&#]v=\d+/, "");

/** Gives the video that plays `src`, still playing, and has nothing more to do with it. */
export type Gives = (src: string) => HTMLVideoElement | null;
/** What plays elsewhere than on a card: the things of an open board (boards/moving.ts). */
const others = new Set<Gives>();
/** Asked for its video when one is opened, until what this answers is called. */
export function alsoPlays(gives: Gives): () => void {
  others.add(gives);
  return () => void others.delete(gives);
}

/**
 * Hands over the video that plays `src` on a card or on a board, still playing: the focused view
 * opens on it and goes on with it. Null when none does.
 */
export function takePlaying(src: string): HTMLVideoElement | null {
  const it = playing;
  if (it?.shown && it.media instanceof HTMLVideoElement && fileAt(it.src) === fileAt(src)) {
    playing = null;
    clearInterval(it.look);
    delete it.card.dataset.alive;
    delete it.media.dataset.shown;
    return it.media;
  }
  for (const gives of others) {
    const v = gives(src);
    if (v) return v;
  }
  return null;
}

// ------------------------------------------------------------------ the pointer

function followPointer(): void {
  const at: Point = { x: Number.NaN, y: Number.NaN };
  let over: HTMLElement | null = null;
  let press: Point | null = null;
  let away = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The card the pointer has rested on before its still was there, which it plays from. */
  let early: HTMLElement | null = null;

  const leave = () => {
    over = null;
    early = null;
    clearTimeout(timer);
    stop();
  };
  const rest = (card: HTMLElement) => {
    clearTimeout(timer);
    const from = { ...at };
    timer = setTimeout(() => {
      if (Math.hypot(at.x - from.x, at.y - from.y) > PASSING_PX) rest(card);
      else if (isThere(stillOf(card))) play(card, at);
      else early = card;
    }, REST_MS);
  };
  const onLoad = (e: Event) => {
    if (!early || e.target !== stillOf(early)) return;
    const card = early;
    early = null;
    play(card, at);
  };
  const onMove = (e: PointerEvent) => {
    // The page moved under the pointer, which itself did not: nothing has been pointed at.
    if (e.clientX === at.x && e.clientY === at.y) return;
    at.x = e.clientX;
    at.y = e.clientY;
    if (e.pointerType === "touch" || away) return;
    if (e.buttons !== 0) {
      if (!press || Math.hypot(at.x - press.x, at.y - press.y) > DRAG_PX) leave();
      return;
    }
    const card = e.target instanceof Element ? e.target.closest<HTMLElement>(CARD) : null;
    if (card === over) return;
    leave();
    over = card;
    if (card) rest(card);
  };

  const quiet = { capture: true, passive: true };
  document.addEventListener("pointermove", onMove, quiet);
  document.addEventListener("load", onLoad, quiet);
  document.addEventListener(
    "pointerdown",
    (e) => {
      press = { x: e.clientX, y: e.clientY };
    },
    quiet,
  );
  document.addEventListener("pointerout", (e) => e.relatedTarget === null && leave(), quiet);
  document.addEventListener(
    "scroll",
    (e) => over && e.target instanceof Node && e.target.contains(over) && leave(),
    quiet,
  );
  document.addEventListener("contextmenu", leave, quiet);
  document.addEventListener("visibilitychange", leave);
  window.addEventListener("blur", () => {
    away = true;
    leave();
  });
  window.addEventListener("focus", () => {
    away = false;
  });
}

// ------------------------------------------------------------------ the sign

/** The sign's box from the card's right and bottom, and a little around it, in px. */
const CORNER = { from: 21, size: 13 };
/** On a card too low or too narrow for that it stands in the middle (alive.css). */
const from = (side: number) => Math.min(CORNER.from, (side + CORNER.size) / 2);
/** The corner is looked at in so many places a side. */
const PLACES = 8;
/** On more places than this share the sign may be lost before it needs an edge. */
const POOR = 0.06;
const SIGN =
  '<svg class="sq-plays" viewBox="0 0 9 10" aria-hidden="true"><path d="M1.2.4 8.4 4.3Q9 5 8.4 5.7L1.2 9.6Q0 10 0 8.8V1.2Q0 0 1.2.4Z"/></svg>';

/** Where the sign's corner of a card is in its picture, which is cut evenly to fill the card. */
export function cornerIn(
  card: { w: number; h: number },
  picture: { w: number; h: number },
): { x: number; y: number; size: number } {
  const scale = Math.max(card.w / picture.w, card.h / picture.h);
  const at = (whole: number, seen: number) =>
    (whole - from(whole) - (whole - seen * scale) / 2) / scale;
  return { x: at(card.w, picture.w), y: at(card.h, picture.h), size: CORNER.size / scale };
}

interface Size {
  w: number;
  h: number;
}

interface Said {
  ink: Ink;
  soft: boolean;
}

/** What was read, by the still and the card's size. */
const inks = new Map<string, Said>();
const MOST_INKS = 2000;
/** Corners are read once the page has not scrolled for so long, and so many at a time. */
const QUIET_MS = 120;
const AT_ONCE = 12;

const inkKey = (card: HTMLElement, { w, h }: Size) =>
  `${read(card).small} ${Math.round(w)} ${Math.round(h)}`;

function sign(card: HTMLElement, { ink, soft }: Said): void {
  if (!card.querySelector(":scope > .sq-plays"))
    stillOf(card)?.insertAdjacentHTML("afterend", SIGN);
  const it = card.querySelector(":scope > .sq-plays");
  it?.setAttribute("data-ink", ink);
  it?.toggleAttribute("data-soft", soft);
}

/**
 * A picture whose pixels a page may read, or null where it does not come. The app serves pictures
 * from an address of their own, so the one that is on the page may not be read.
 */
export function readable(src: string): Promise<HTMLImageElement | null> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  return img.decode().then(
    () => img,
    () => null,
  );
}

/** Reads the corners of `cards` in one go: each reading waits for all the page has to draw. */
async function readInks(cards: readonly (readonly [HTMLElement, Size])[]): Promise<Said[]> {
  const pictures = await Promise.all(cards.map(([card]) => readable(read(card).small)));
  const strip = document.createElement("canvas");
  strip.width = PLACES;
  strip.height = PLACES * cards.length;
  const g = strip.getContext("2d", { willReadFrequently: true });
  if (!g) return [];
  g.imageSmoothingQuality = "high";
  const paint = (drawn: boolean) => {
    for (const [i, [card, size]] of cards.entries()) {
      // A picture that cannot be read has its own color still.
      g.fillStyle = card.style.backgroundColor || "#808080";
      g.fillRect(0, i * PLACES, PLACES, PLACES);
      const img = drawn && pictures[i];
      if (!img) continue;
      const at = cornerIn(size, { w: img.naturalWidth, h: img.naturalHeight });
      g.drawImage(img, at.x, at.y, at.size, at.size, 0, i * PLACES, PLACES, PLACES);
    }
    const { data } = g.getImageData(0, 0, PLACES, strip.height);
    const each = PLACES * PLACES * 4;
    return cards.map((_, i) => inkOver(data.subarray(i * each, (i + 1) * each), "light", POOR));
  };
  try {
    return paint(true);
  } catch {
    // Kept from the page: a canvas drawn on by it says nothing more.
    strip.width = PLACES;
    return paint(false);
  }
}

function signCards(): void {
  const wanted = new Map<HTMLElement, Size>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (ms: number) => {
    clearTimeout(timer);
    if (wanted.size > 0) timer = setTimeout(readSome, ms);
  };
  const readSome = async () => {
    const cards: [HTMLElement, Size][] = [];
    for (const [card, size] of wanted) {
      if (cards.length === AT_ONCE) break;
      wanted.delete(card);
      if (card.isConnected && card.dataset.plays) cards.push([card, size]);
    }
    // All of them may have gone, or show something else by now.
    if (cards.length === 0) return;
    const keys = cards.map(([card, size]) => inkKey(card, size));
    const said = await readInks(cards);
    if (inks.size > MOST_INKS) inks.clear();
    for (const [i, [card, size]] of cards.entries()) {
      const [key = "", ink] = [keys[i], said[i]];
      if (!ink) continue;
      inks.set(key, ink);
      // It may say something else by now.
      if (card.dataset.plays && inkKey(card, size) === key) sign(card, ink);
    }
    soon(0);
  };
  // Tells a card's size without asking for it, once it is watched and each time it changes.
  const sizes = new ResizeObserver((entries) => {
    for (const { target, contentRect: r } of entries) {
      const card = target as HTMLElement;
      const size = { w: r.width, h: r.height };
      const known = inks.get(inkKey(card, size));
      wanted.delete(card);
      if (r.width === 0) sizes.unobserve(card);
      else if (known) sign(card, known);
      else wanted.set(card, size);
    }
    soon(QUIET_MS);
  });
  const drawn = (img: Element | EventTarget | null) => {
    const card = img instanceof HTMLImageElement ? img.parentElement : null;
    if (!card?.matches(CARD) || img !== stillOf(card)) return;
    sizes.unobserve(card);
    sizes.observe(card);
  };
  // Every still that is drawn from here on, and those that have been.
  document.addEventListener("load", (e) => drawn(e.target), { capture: true });
  for (const card of document.querySelectorAll<HTMLElement>(CARD)) {
    const still = stillOf(card);
    if (still?.complete && still.naturalWidth) drawn(still);
  }
  document.addEventListener("scroll", () => soon(QUIET_MS), { capture: true, passive: true });
}

/** Once for the page. */
export function bringAlive(): true {
  signCards();
  followPointer();
  return true;
}
