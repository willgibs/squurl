// The way between the Collections page and a collection's own: the pictures of its shelf go to
// their places in the grid and its name to the heading, on the grid's own spring, and going back
// they return.
//
// The page itself changes at once. Over it stays a still copy of the one that was left, until the
// new one has its places; then the pictures both show travel between their two places, the rest of
// the copy fades, and what is new comes in under them. The copies are for the eye alone, and never
// in the way: a press, a key, a scroll or a resize ends the flight with the page as it is.
import type { CollectionID, Item, ItemID } from "@squurl/api/types";
import { SPRING_RELAYOUT, springEasing } from "@squurl/tokens";
import { type RefObject, useEffect, useState } from "react";
import { stillMotion } from "../collections/useShelfGlide.ts";
import type { GridHandle } from "../grid/index.ts";

/** What was left fades this fast; what is new comes in this much later, over this long. */
const OUT_MS = 85;
const IN_AFTER_MS = 140;
const IN_MS = 160;
/** How far what is new rises, in px. */
const RISE = 18;
/** A page without its places by now comes plainly. */
const PATIENCE_MS = 250;
/** Pictures bound for further than this past the window fade instead of leaving it. */
const FAR = 400;

interface Traveler {
  /** Its copy, taken out of the still page as it sets off. */
  copy: HTMLElement;
  from: DOMRect;
}

type Grid = GridHandle<ItemID, Item>;

const SHELVES = ".sq-collections";
const NAME = ".sq-shell-head-name";
const shelfOf = (area: ParentNode, id: CollectionID) =>
  area.querySelector<HTMLElement>(`.sq-collection[data-id="${id}"]`);
const picturesOf = (shelf: ParentNode) => [
  ...shelf.querySelectorAll<HTMLElement>(".sq-shelf-picture[data-item]"),
];

export class ShelfFlight {
  private layer: HTMLElement | null = null;
  private frame = 0;
  private stops: (() => void)[] = [];

  constructor(
    private readonly area: () => HTMLElement | null,
    private readonly grid: () => Grid | null,
  ) {}

  /** Before the page changes: from the Collections page into `id`. */
  open(id: CollectionID): void {
    const area = this.area();
    const shelf = area && shelfOf(area, id);
    if (!area || !shelf) return;
    this.leave(area, id, "in", (copy) => {
      const own = shelfOf(copy, id);
      const name = shelf.querySelector<HTMLElement>(".sq-collection-link");
      const nameCopy = own?.querySelector<HTMLElement>(".sq-collection-link");
      const copies = own ? picturesOf(own) : [];
      return {
        name: name && nameCopy ? { copy: nameCopy, from: name.getBoundingClientRect() } : null,
        pictures: picturesOf(shelf).map(
          (el, i) => [el.dataset.item as ItemID, el, copies[i]] as const,
        ),
      };
    });
  }

  /** Before the page changes: from a collection's own page back to its shelf. */
  close(): void {
    const area = this.area();
    const head = area?.querySelector<HTMLElement>(".sq-shell-head[data-collection]");
    const ctl = this.grid()?.controller;
    if (!area || !head || !ctl) return;
    const cards = [...area.querySelectorAll<HTMLElement>(".sq-grid-card")];
    this.leave(area, head.dataset.collection as CollectionID, "out", (copy) => {
      const copies = [...copy.querySelectorAll<HTMLElement>(".sq-grid-card")];
      const name = head.querySelector<HTMLElement>(NAME);
      const nameCopy = copy.querySelector<HTMLElement>(NAME);
      return {
        name: name && nameCopy ? { copy: nameCopy, from: name.getBoundingClientRect() } : null,
        pictures: cards.map(
          (el, i) => [ctl.rows.idAt(Number(el.dataset.idx)), el, copies[i]] as const,
        ),
      };
    });
  }

  /** Ends at once, with the new page as it is. */
  end(): void {
    cancelAnimationFrame(this.frame);
    for (const stop of this.stops.splice(0)) stop();
    this.layer?.remove();
    this.layer = null;
  }

  private leave(
    area: HTMLElement,
    id: CollectionID,
    way: "in" | "out",
    find: (copy: HTMLElement) => {
      name: Traveler | null;
      pictures: (readonly [ItemID, HTMLElement, HTMLElement | undefined])[];
    },
  ): void {
    this.end();
    if (stillMotion()) return;
    const layer = document.createElement("div");
    layer.className = "sq-flight";
    layer.inert = true;
    layer.setAttribute("aria-hidden", "true");
    const still = layer.appendChild(document.createElement("div"));
    still.className = "sq-flight-still";
    const seen = area.getBoundingClientRect();
    for (const child of area.children) still.append(child.cloneNode(true));
    // A copied picture is decoded with the frame that draws it, so none blinks out.
    for (const img of still.querySelectorAll("img")) img.decoding = "sync";
    for (const el of still.querySelectorAll("[id]")) el.removeAttribute("id");
    const scrolled = `${SHELVES}, .sq-shelf-strip, .sq-shell-grid`;
    const was = [...area.querySelectorAll<HTMLElement>(scrolled)].map(
      (el) => [el.scrollTop, el.scrollLeft] as const,
    );
    const { name, pictures } = find(still);
    const travelers = new Map<ItemID, Traveler>();
    for (const [item, el, copy] of pictures) {
      const from = el.getBoundingClientRect();
      const inView =
        from.right > seen.left &&
        from.left < seen.right &&
        from.bottom > seen.top &&
        from.top < seen.bottom;
      if (copy && inView) travelers.set(item, { copy, from });
    }
    area.append(layer);
    still.querySelectorAll<HTMLElement>(scrolled).forEach((el, i) => {
      const [top, left] = was[i] ?? [0, 0];
      el.scrollTop = top;
      el.scrollLeft = left;
    });
    this.layer = layer;
    for (const type of ["pointerdown", "wheel", "keydown", "resize"] as const) {
      const stop = () => this.end();
      window.addEventListener(type, stop, { capture: true, passive: true });
      this.stops.push(() => window.removeEventListener(type, stop, { capture: true }));
    }
    const since = performance.now();
    const look = () => {
      const page = way === "in" ? this.gridPlaces(area) : this.shelfPlaces(area, id);
      if (page === "elsewhere") this.end();
      else if (page) this.fly(layer, still, name, travelers, page);
      else if (performance.now() - since > PATIENCE_MS) this.end();
      else this.frame = requestAnimationFrame(look);
    };
    this.frame = requestAnimationFrame(look);
  }

  /** The collection's own page, once its first rows (or the news that it has none) are here. */
  private gridPlaces(area: HTMLElement): Places | null {
    const grid = this.grid();
    const ctl = grid?.controller;
    if (!ctl || (ctl.loading && ctl.rows.count === 0)) return null;
    const cards = [...area.querySelectorAll<HTMLElement>(":scope > .sq-shell-grid .sq-grid-card")];
    if (ctl.rows.count > 0 && cards.length === 0) return null;
    return {
      name: area.querySelector<HTMLElement>(`:scope > .sq-shell-head ${NAME}`),
      at: new Map(cards.map((el) => [ctl.rows.idAt(Number(el.dataset.idx)), el])),
      rest: [...area.querySelectorAll<HTMLElement>(":scope > .sq-shell-head > :not(h1)")],
    };
  }

  /** The Collections page, once it stands: "elsewhere" when the shelf is not in its view. */
  private shelfPlaces(area: HTMLElement, id: CollectionID): Places | "elsewhere" | null {
    const page = area.querySelector<HTMLElement>(`:scope > ${SHELVES}`);
    const others = [...(page?.querySelectorAll<HTMLElement>(".sq-collection") ?? [])];
    if (!page || others.length === 0) return null;
    const shelf = shelfOf(page, id);
    const seen = page.getBoundingClientRect();
    const at = shelf?.getBoundingClientRect();
    if (!shelf || !at || at.bottom <= seen.top || at.top >= seen.bottom) return "elsewhere";
    return {
      name: shelf.querySelector<HTMLElement>(".sq-collection-link"),
      at: new Map(picturesOf(shelf).map((el) => [el.dataset.item as ItemID, el])),
      rest: others.filter((el) => el !== shelf),
    };
  }

  private fly(
    layer: HTMLElement,
    still: HTMLElement,
    name: Traveler | null,
    travelers: ReadonlyMap<ItemID, Traveler>,
    page: Places,
  ): void {
    const ease = springEasing(SPRING_RELAYOUT);
    const box = layer.getBoundingClientRect();
    const spring = { duration: ease.duration, easing: ease.easing, fill: "both" as const };
    const run = (el: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) => {
      const a = el.animate(frames, options);
      this.stops.push(() => a.cancel());
      return a;
    };
    /** The one below keeps out of sight until its copy is there. */
    const wait = (el: HTMLElement) =>
      run(el, [{ opacity: 0 }, { opacity: 0 }], { duration: ease.duration, fill: "both" });
    const comeIn = (el: HTMLElement, rise: number) =>
      run(
        el,
        [
          { opacity: 0, translate: `0 ${rise}px` },
          { opacity: 1, translate: "0 0" },
        ],
        { duration: IN_MS, delay: IN_AFTER_MS, easing: "ease-out", fill: "backwards" },
      );
    const send = (copy: HTMLElement, from: DOMRect, to: DOMRect, scale: [number, number]) => {
      copy.classList.add("sq-flight-traveler");
      copy.style.width = `${to.width}px`;
      copy.style.height = `${to.height}px`;
      const at = (r: DOMRect, s: [number, number]) =>
        `translate(${r.left - box.left}px, ${r.top - box.top}px) scale(${s[0]}, ${s[1]})`;
      layer.append(copy);
      run(copy, [{ transform: at(from, scale) }, { transform: at(to, [1, 1]) }], spring);
    };

    // The first picture of the order goes on top, so they are laid down from the last.
    const going: [HTMLElement, Traveler, DOMRect][] = [];
    for (const [item, el] of page.at) {
      const t = travelers.get(item);
      const to = el.getBoundingClientRect();
      if (t && to.top < box.bottom + FAR && to.bottom > box.top - FAR) going.push([el, t, to]);
      else comeIn(el, RISE);
    }
    for (const [el, t, to] of going.reverse()) {
      wait(el);
      send(t.copy, t.from, to, [t.from.width / to.width, t.from.height / to.height]);
    }
    if (page.name) {
      const to = page.name.getBoundingClientRect();
      const px = (el: HTMLElement) => Number.parseFloat(getComputedStyle(el).fontSize);
      // A name on several lines has no one place to come from: it comes in with the rest.
      const oneLine = (r: DOMRect, el: HTMLElement) => r.height < px(el) * 2;
      const seen = (r: DOMRect) => r.bottom > box.top && r.top < box.bottom;
      const inView = seen(to) && !!name && seen(name.from);
      if (name && inView && oneLine(to, page.name) && oneLine(name.from, name.copy)) {
        const s = px(name.copy) / px(page.name);
        const copy = page.name.cloneNode(true) as HTMLElement;
        name.copy.style.visibility = "hidden";
        // The name travels alone: a shelf's count fades with its page, or comes in with it.
        const count = (el: HTMLElement) => el.querySelector<HTMLElement>(".sq-collection-count");
        count(name.copy)?.style.setProperty("visibility", "visible");
        const arriving = count(copy);
        if (arriving) comeIn(arriving, 0);
        wait(page.name);
        send(copy, name.from, to, [s, s]);
      } else comeIn(page.name, 0);
    }
    for (const el of page.rest) comeIn(el, 0);
    run(still, [{ opacity: 1 }, { opacity: 0 }], {
      duration: OUT_MS,
      easing: "ease-out",
      fill: "both",
    });
    const all = window.setTimeout(() => this.end(), ease.duration + 20);
    this.stops.push(() => clearTimeout(all));
  }
}

/** The shell's one flight, over `area`. */
export function useShelfFlight(
  area: RefObject<HTMLElement | null>,
  grid: RefObject<Grid | null>,
): ShelfFlight {
  const [flight] = useState(
    () =>
      new ShelfFlight(
        () => area.current,
        () => grid.current,
      ),
  );
  useEffect(() => () => flight.end(), [flight]);
  return flight;
}

interface Places {
  name: HTMLElement | null;
  /** The new page's own elements, by item. */
  at: ReadonlyMap<ItemID, HTMLElement>;
  /** What else is new and comes in. */
  rest: readonly HTMLElement[];
}
