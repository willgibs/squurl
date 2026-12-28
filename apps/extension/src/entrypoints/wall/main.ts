// The wall of Choose Pictures…: the page's pictures as tiles to press. It runs in a frame without
// the browser's cookies (wall-panel.ts) and only shows and chooses; the worker saves. Names are text
// from outside and go in as text; addresses go into `src` alone.
import { MARK } from "../../last-save.ts";
import type { PagePicture, PagePictures } from "../../page-pictures.ts";
import { counted } from "../../popup-view.ts";
import type { FromWall, Going, ToWall } from "../../wall-messages.ts";
import { beside, fitShape, type Place, wallOf } from "../../wall-rows.ts";

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const [scroller, wall, end] = [byId("scroller"), byId("wall"), byId("end")];
const [says, about] = [byId("says"), byId("about")];
const [stop, save] = [byId("stop") as HTMLButtonElement, byId("save") as HTMLButtonElement];
const glyph = (name: string) =>
  (byId(`${name}-glyph`) as HTMLTemplateElement).content.cloneNode(true);
const tell = (message: FromWall) => parent.postMessage(message, location.origin);

/** The wall is at most this high, and at least so that a line of words stands well in it. */
const HIGHEST = 440;
const LOWEST = 150;
/** Only such a frame sends no cookies; anywhere else the wall stays without its pictures. */
const bare = (window as { credentialless?: boolean }).credentialless === true;
const still = matchMedia("(prefers-reduced-motion: reduce)");

interface Tile {
  picture: PagePicture;
  el: HTMLElement;
  chosen: boolean;
  became: "" | "saved" | "failed";
  /** Why it failed. */
  why: string;
  /** The site did not send it again: its name stands in its place. */
  unseen: boolean;
}

let tiles: Tile[] = [];
let places: Place[] = [];
let page: PagePictures | undefined;
/** The tile Tab leads to. */
let here = 0;
/** Where a press with Shift begins. */
let from = 0;
/** The tiles that were sent last, in their order. */
let sent: Tile[] = [];
let going: Going | undefined;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "") {
  const node = document.createElement(tag);
  if (text !== "") node.textContent = text;
  if (cls !== "") node.className = cls;
  return node;
}

const sizeOf = ({ width, height }: PagePicture, by: string) =>
  width > 0 ? `${width}${by}${height}` : "";

function name(tile: Tile): void {
  const { picture, became, why, unseen } = tile;
  const size = sizeOf(picture, " by ");
  tile.el.ariaLabel = [
    picture.name,
    ...(picture.kind === "video" ? ["video"] : []),
    ...(size === "" ? [] : [size]),
    ...(unseen ? ["not shown"] : []),
    ...(became === "saved" ? ["in Squurl"] : became === "failed" ? [`not saved. ${why}`] : []),
  ].join(", ");
  tile.el.title = became === "failed" ? `Could not be saved. ${why}` : "";
}

/** What can still be chosen. */
const open = () => tiles.filter((tile) => tile.became !== "saved");
const chosen = () => tiles.filter((tile) => tile.chosen);

function bar(): void {
  const left = open();
  const picked = chosen();
  const saving = going?.saving === true;
  const videos = tiles.filter((tile) => tile.picture.kind === "video").length;
  stop.hidden = !saving || going?.marks === "";
  save.hidden = saving || left.length === 0;
  save.disabled = saving;
  // The strong button is for what was chosen, or for the one picture there is.
  save.classList.toggle("strong", picked.length > 0 || tiles.length === 1);
  save.textContent =
    picked.length > 0
      ? `Save ${picked.length}`
      : left.length === 1
        ? "Save"
        : `Save All ${left.length}`;
  if (saving) {
    const done = [...(going?.marks ?? "")].filter((mark) => mark !== MARK.waiting).length;
    const all = going?.marks.length ?? 0;
    says.textContent = all === 0 ? "Saving…" : `Saving ${done} of ${all}…`;
  } else if (going !== undefined && going.says !== "") says.textContent = going.says;
  else if (picked.length > 0) says.textContent = `${picked.length} of ${tiles.length} chosen`;
  else {
    const pictures = tiles.length - videos;
    says.textContent = [
      ...(pictures > 0 ? [counted(pictures, { what: "picture" })] : []),
      ...(videos > 0 ? [counted(videos, { what: "video" })] : []),
    ].join(", ");
  }
}

/** The name and size of the picture under the pointer or the keys, in place of the count. */
function tellAbout(tile: Tile | undefined): void {
  about.hidden = tile === undefined;
  says.classList.toggle("under", tile !== undefined);
  if (tile === undefined) return;
  const [first, second] = about.children;
  if (first) first.textContent = tile.picture.name;
  if (second) second.textContent = sizeOf(tile.picture, " × ");
}

function choose(tile: Tile, on = !tile.chosen): void {
  if (tile.became === "saved") return;
  // What was said of the last save has been read by now.
  if (going?.saving === false) going = undefined;
  tile.chosen = on;
  tile.el.ariaSelected = String(on);
}

function goTo(index: number, focus = true): void {
  const tile = tiles[index];
  if (tile === undefined) return;
  const before = tiles[here];
  if (before !== undefined) before.el.tabIndex = -1;
  here = index;
  tile.el.tabIndex = 0;
  if (!focus) return;
  tile.el.focus({ preventScroll: true });
  tile.el.scrollIntoView({ block: "nearest", behavior: "instant" });
}

function press(index: number, range: boolean): void {
  const tile = tiles[index];
  if (tile === undefined) return;
  if (range) {
    const [a, b] = [Math.min(from, index), Math.max(from, index)];
    for (const one of tiles.slice(a, b + 1)) choose(one, true);
  } else {
    choose(tile);
    from = index;
  }
  bar();
}

/** Plays the loop under the pointer or the keys, and lets it rest again. */
function play(tile: Tile, on: boolean): void {
  if (tile.picture.kind !== "video" || !bare || (on && still.matches)) return;
  let video = tile.el.querySelector("video");
  if (!on) {
    video?.pause();
    return;
  }
  if (video === null) {
    video = film(tile);
    video.preload = "auto";
    tile.el.querySelector("img")?.after(video);
  }
  void video.play().catch(() => undefined);
}

function film(tile: Tile): HTMLVideoElement {
  const video = el("video");
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.disablePictureInPicture = true;
  video.preload = "metadata";
  video.addEventListener("loadeddata", () => {
    tile.el.classList.add("in");
    learn(tile, video.videoWidth, video.videoHeight);
  });
  video.src = tile.picture.address;
  return video;
}

/** The size of one that was not known until it was here. */
function learn(tile: Tile, width: number, height: number): void {
  if (tile.picture.width > 0 || width === 0) return;
  // The address on show may be a lighter one than what is saved: then its size says nothing.
  if (tile.picture.kind === "image" && tile.picture.shown !== tile.picture.address) return;
  tile.picture.width = width;
  tile.picture.height = height;
  name(tile);
}

function unseen(tile: Tile): void {
  tile.unseen = true;
  tile.el.classList.add("unseen");
  tile.el.querySelector("img, video")?.remove();
  const words = el("span", tile.picture.name, "words");
  words.dir = "auto";
  tile.el.prepend(glyph("picture"), words);
  name(tile);
}

/** Loads what a tile shows, once it is near the window. */
function load(tile: Tile): void {
  const { shown } = tile.picture;
  if (!bare) {
    unseen(tile);
    return;
  }
  if (shown === "") {
    const video = film(tile);
    video.addEventListener("error", () => unseen(tile));
    tile.el.prepend(video);
    return;
  }
  const img = el("img");
  img.alt = "";
  img.decoding = "async";
  img.draggable = false;
  img.referrerPolicy = "no-referrer";
  img.addEventListener("load", () => {
    tile.el.classList.add("in");
    learn(tile, img.naturalWidth, img.naturalHeight);
  });
  img.addEventListener("error", () => {
    // Some sites send a picture to another page only when it is asked for by the rules of sharing.
    if (img.crossOrigin === null) {
      img.crossOrigin = "anonymous";
      img.src = shown;
    } else unseen(tile);
  });
  img.src = shown;
  tile.el.prepend(img);
}

const near = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      near.unobserve(target);
      const tile = tiles.find((one) => one.el === target);
      if (tile !== undefined) load(tile);
    }
  },
  { root: scroller, rootMargin: "300px 0px" },
);

function make(picture: PagePicture): Tile {
  const box = el("div", "", "tile");
  const tile: Tile = { picture, el: box, chosen: false, became: "", why: "", unseen: false };
  box.role = "option";
  box.tabIndex = -1;
  box.ariaSelected = "false";
  const shape = fitShape(picture.shape);
  if (picture.shape > shape) box.classList.add("wide");
  if (picture.shape < shape) box.classList.add("tall");
  if (picture.kind === "video") {
    const sign = el("span", "", "play");
    sign.append(glyph("play"));
    box.append(sign);
  }
  const mark = el("span", "", "mark");
  mark.append(glyph("check"), glyph("failed"));
  box.append(mark);
  name(tile);
  return tile;
}

function lay(): void {
  const width = wall.clientWidth;
  if (width === 0) return;
  const made = wallOf(
    tiles.map((tile) => tile.picture.shape),
    width,
  );
  places = made.places;
  wall.style.height = `${made.height}px`;
  for (const [index, { left, top, width, height }] of places.entries()) {
    const style = tiles[index]?.el.style;
    if (style === undefined) continue;
    Object.assign(style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
  }
}

const STREAMS = (count: number) =>
  `${count === 1 ? "1 video only streams, so there is no file to save. Record it" : `${count} videos only stream, so there are no files to save. Record them`} with ⌘⇧5 into a watched folder, and Squurl adds ${count === 1 ? "it" : "them"}.`;

/** What stands under the pictures, or in their place where there are none. */
function closing(shown: PagePictures, scrolled: boolean): void {
  const none = tiles.length === 0;
  end.className = none ? "none" : "";
  end.replaceChildren();
  if (none) {
    end.append(el("h1", scrolled ? "No pictures found" : "No pictures here"));
    if (!shown.more || scrolled) {
      end.append(el("p", "Capture Visible Page saves what the tab shows."));
    }
  }
  if (shown.beyond > 0) {
    end.append(el("p", `These are the largest ${tiles.length} of ${tiles.length + shown.beyond}.`));
  }
  if (shown.streams > 0) end.append(el("p", STREAMS(shown.streams)));
  if (shown.more && scrolled) {
    end.append(el("p", "The page goes on. This is what a long part of it holds."));
  }
  if (!shown.more || scrolled) return;
  end.append(el("p", "Some pages load more pictures as they are scrolled."));
  const more = el("button", "Scroll for More");
  more.type = "button";
  more.addEventListener("click", () => {
    more.disabled = true;
    more.textContent = "Scrolling the Page…";
    tell({ scroll: true });
  });
  end.append(more);
}

/** The whole wall anew; what was chosen or saved from the page before stays so. */
function show(next: PagePictures, scrolled: boolean): void {
  const before = new Map(tiles.map((tile) => [tile.picture.address, tile]));
  const added = scrolled && tiles.length > 0;
  page = next;
  near.disconnect();
  tiles = next.pictures.map((picture) => before.get(picture.address) ?? make(picture));
  wall.replaceChildren(...tiles.map((tile) => tile.el));
  wall.hidden = tiles.length === 0;
  closing(next, scrolled);
  lay();
  for (const tile of tiles) {
    if (!tile.unseen && tile.el.querySelector("img, video") === null) near.observe(tile.el);
  }
  bar();
  if (added) says.textContent = `${tiles.length - before.size} more found`;
  fit();
  goTo(0, false);
  (tiles[0]?.el ?? end.querySelector("button") ?? scroller).focus({ preventScroll: true });
  scroller.scrollTop = 0;
}

function fit(): void {
  const foot = document.querySelector("footer") as HTMLElement;
  foot.hidden = tiles.length === 0;
  const want = Math.min(HIGHEST, Math.max(LOWEST, wall.offsetHeight + end.offsetHeight + 28));
  tell({ height: Math.ceil(want + foot.offsetHeight) });
}

function follow(next: Going): void {
  going = next;
  const why = [...next.why];
  for (const [index, tile] of next.marks === "" ? [] : sent.entries()) {
    const mark = next.marks[index];
    const became =
      mark === undefined || mark === MARK.waiting ? "" : mark === MARK.failed ? "failed" : "saved";
    const reason = became === "failed" ? (why.shift() ?? "") : "";
    // One that was never sent is still chosen when the person presses Stop.
    if (became === "" || (became === tile.became && reason === tile.why)) continue;
    tile.why = reason;
    tile.became = became;
    tile.chosen = false;
    tile.el.ariaSelected = "false";
    tile.el.ariaDisabled = became === "saved" ? "true" : null;
    tile.el.dataset["became"] = became;
    name(tile);
  }
  bar();
}

addEventListener("message", (event: MessageEvent<ToWall>) => {
  if (event.source !== parent || event.origin !== location.origin) return;
  const said = event.data;
  if ("show" in said) {
    keys(said.keys);
    show(said.show, said.scrolled);
  } else if ("going" in said) follow(said.going);
  else {
    end.className = "none";
    end.replaceChildren(
      el("h1", "The browser did not let Squurl look at this page"),
      el("p", "Capture Visible Page saves what the tab shows."),
    );
    fit();
    scroller.focus();
  }
});

const indexOf = (target: EventTarget | null) => {
  const box = target instanceof Element ? target.closest(".tile") : null;
  return tiles.findIndex((tile) => tile.el === box);
};

wall.addEventListener("click", (event) => {
  const index = indexOf(event.target);
  if (index < 0) return;
  goTo(index, false);
  press(index, event.shiftKey);
});
/** The tile the keys stand on as the pointer leaves one, or the pointer as the focus does. */
function stays(left: string, used: boolean): Element | null {
  if (left === "pointerout") return used ? document.activeElement : null;
  return used ? null : wall.querySelector(".tile:hover");
}
for (const [name, on] of [
  ["pointerover", true],
  ["pointerout", false],
  ["focusin", true],
  ["focusout", false],
] as const) {
  wall.addEventListener(name, (event) => {
    const tile = tiles[indexOf(event.target)];
    const other = (event as PointerEvent | FocusEvent).relatedTarget;
    if (tile === undefined || indexOf(other) === tiles.indexOf(tile)) return;
    // The keys' own tile has its name shown only while the keys are used.
    const used = document.body.classList.contains("keys");
    if (name === "focusin" && !used) return;
    tellAbout(on ? tile : tiles[indexOf(stays(name, used))]);
    play(tile, on);
  });
}

save.addEventListener("click", (event) => {
  if (event.detail > 1 || going?.saving === true) return;
  const picked = chosen();
  sent = picked.length > 0 ? picked : open();
  going = { marks: MARK.waiting.repeat(sent.length), saving: true, says: "", why: [] };
  tell({ save: sent.map((tile) => tiles.indexOf(tile)) });
  stop.disabled = false;
  bar();
  stop.focus();
});
stop.addEventListener("click", () => {
  tell({ stop: true });
  stop.disabled = true;
});

/** The focus is drawn on a tile for whoever uses the keys, and for nobody else. */
function keys(on: boolean): void {
  document.body.classList.toggle("keys", on);
}
document.addEventListener("pointerdown", () => keys(false), true);

const STEPS: Record<string, (index: number) => number> = {
  ArrowRight: (index) => Math.min(tiles.length - 1, index + 1),
  ArrowLeft: (index) => Math.max(0, index - 1),
  ArrowDown: (index) => beside(places, index, 1),
  ArrowUp: (index) => beside(places, index, -1),
  Home: () => 0,
  End: () => tiles.length - 1,
};

document.addEventListener("keydown", (event) => {
  if (!["Meta", "Shift", "Control", "Alt"].includes(event.key)) keys(true);
  if (event.key === "Escape") {
    event.preventDefault();
    tell({ back: true });
    return;
  }
  if (event.metaKey && event.key.toLowerCase() === "a" && tiles.length > 0) {
    event.preventDefault();
    const every = open().every((tile) => tile.chosen);
    for (const tile of open()) choose(tile, !every);
    bar();
    return;
  }
  const index = indexOf(event.target);
  if (index < 0 || event.metaKey || event.ctrlKey || event.altKey) return;
  const step = STEPS[event.key];
  if (step !== undefined) {
    event.preventDefault();
    goTo(step(index));
    if (event.shiftKey) press(here, true);
  } else if (event.key === " " || event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat) press(index, event.shiftKey);
  }
});

new ResizeObserver(() => {
  if (page !== undefined) lay();
}).observe(wall);
tell({ ready: true });
