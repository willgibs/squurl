// The pages of a saved PDF, one under the other, scrolled by the web view itself so that the
// trackpad's own momentum carries them. The stage (FocusStage.tsx) keeps the zoom and asks for a
// view of the page shown; this places the pages, asks for their pictures and says where they are.
// The host draws one page at a time, in the order asked, so the page looked at is asked for first, a
// neighbor only once that has come, and what has gone by is dropped.
import type { Item, ItemID, ItemsPagesResult } from "@squurl/api/types";
import { pageZoom, screenPixels } from "@squurl/canvas/density";
import { tileOf } from "@squurl/data";
import { duration, ease, prefersReducedMotion, SPRING_MORPH, springEasing } from "@squurl/tokens";
import {
  type CSSProperties,
  Fragment,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Pace, PictureFlight } from "../grid/morph.ts";
import type { HostServices } from "../host.ts";
import { isSvg, isUndrawn, isWithoutPreview } from "./details.ts";
import { pageNumber } from "./matchCaption.ts";
import {
  type PagePart,
  type PdfDoc,
  partOf,
  pdfDoc,
  pointsOf,
  sizeOf,
  stripOf,
} from "./pdfPages.ts";
import { fitArea, openingRect, type Rect, type Size, type Stage, type View } from "./zoom.ts";

/**
 * A scroll at Fit comes to rest on a whole page. False lets it rest anywhere; the keys still go
 * from page to page.
 */
const RESTS_ON_A_PAGE = true;
/** The stops a flick can come to rest on: this many pages each way are laid out, no more. */
const STOPS = 30;
/** Movement is over once nothing has moved for this long: then the part on screen is asked for. */
const REST_MS = 140;
/** WebKit takes this long at the most to know of a snap that was given back. */
const GIVEN_MS = 100;
/** This close to its place a page is at rest. */
const CLOSE = 4;
/** A push of the wheel over a control turns the page from here, in px. */
const PUSH = 30;
/** Pages this far from the one shown keep their pictures. */
const KEEP = 2;

export interface PagesSource {
  of(id: ItemID, from: number): Promise<ItemsPagesResult>;
  url: NonNullable<HostServices["pageUrl"]>;
  /** Goes up when the file may be another: its pages are counted and drawn anew. */
  version: number;
}

/** What the core says of a PDF: its pages, why it does not open, or nothing (yet). An SVG is a document
 * of one page, or `undrawn`. */
export type PdfKnown = PdfDoc | "locked" | "unreadable" | "undrawn" | null;

export function usePdf(item: Item | null, source: PagesSource | undefined): PdfKnown {
  const [known, setKnown] = useState<{ id: ItemID; is: PdfKnown } | null>(null);
  const [turn, setTurn] = useState(0);
  const wanted = source && item?.mime === "application/pdf" ? item : null;
  const id = wanted?.id;
  const of = source?.of;
  /** The record it was asked with, while the answer is that the PDF is still to be read. */
  const pending = useRef<{ id: ItemID; with: Item | null } | null>(null);
  /** The version of the media its pages were counted at. */
  const version = source?.version ?? 0;
  const counted = useRef(version);
  const record = useRef(wanted);
  record.current = wanted;
  // Asked once for each opening: asking is what tries a PDF once more that was set aside after a
  // crash.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a turn is what asks again.
  useEffect(() => {
    pending.current = null;
    if (!of || !id) return;
    const asked = record.current;
    counted.current = version;
    let gone = false;
    void (async () => {
      const first = await of(id, 1);
      if (first.state === "pending") return "pending";
      if (first.state === "locked" || first.state === "unreadable") return first.state;
      const sizes = [...first.sizes];
      for (let next = first.next; next && !gone; ) {
        const more = await of(id, next);
        sizes.push(...more.sizes);
        next = more.next;
      }
      return first.state === "ready" ? pdfDoc(first.count, sizes) : null;
    })()
      // A core that knows nothing of pages: the first page's picture stays, as before.
      .catch(() => null)
      .then((is) => {
        if (gone) return;
        if (is !== "pending") setKnown({ id, is });
        else pending.current = { id, with: asked };
      });
    return () => {
      gone = true;
    };
  }, [of, id, turn]);
  // An event brings a new record once a PDF that was still to be read has been.
  useEffect(() => {
    const p = pending.current;
    if (wanted && p?.id === wanted.id && p.with !== wanted) setTurn((n) => n + 1);
  }, [wanted]);
  // The file was replaced: what is shown stays until the new pages are known. Not for one that does
  // not open, which a person tries again by opening it again.
  const read = known?.id === id && known?.is !== null && typeof known?.is !== "string";
  useEffect(() => {
    if (read && counted.current !== version) setTurn((n) => n + 1);
  }, [read, version]);
  const svg = source && item && isSvg(item) ? item : null;
  const { width = 0, height = 0 } = svg ?? {};
  const sheet = useMemo(
    () => pdfDoc(1, width && height ? [{ page: 1, width, height }] : [], 1),
    [width, height],
  );
  const undrawn = !!svg && isUndrawn(svg);
  const ask = source?.of;
  const bare = item && (undrawn || isWithoutPreview(item)) ? item.id : undefined;
  // It has no pages to tell of. Asked for by the person who opened it, the core tries once more to make
  // the picture of one it had given up on.
  useEffect(() => {
    if (ask && bare) ask(bare, 1).catch(() => {});
  }, [ask, bare]);
  // One that was just added is still to be drawn.
  if (svg) return !undrawn ? sheet : svg.analysis === "pending" ? null : "undrawn";
  return known && known.id === id ? known.is : null;
}

/** Where the strip is: the page shown, and where that page is drawn in the window. */
export interface PagesAt {
  page: number;
  view: View;
  /** Between two pages, or moving to one. */
  between: boolean;
}

export interface PagesHandle {
  key(e: KeyboardEvent): boolean;
  /** To the next page or the one before. */
  turn(dir: 1 | -1): void;
  /** To a page, or the last one if there are fewer: a neighbor glides in, any other is there. */
  to(page: number): void;
  /** Draws `page` at a view; null, at rest at its Fit. `glide`: it is seen to go there. One further on
   * than the next is turned to at once, as a page is, and sets out from where the one before it was. */
  show(view: View | null, page: number, glide?: boolean): void;
  /** Where a page is drawn in the window now, on its way or not. */
  drawn(page: number): Rect;
  /** Moves by a wheel that turned over a control on the stage. */
  wheel(dx: number, dy: number): void;
}

export interface PdfPagesProps {
  doc: PdfDoc;
  item: Item;
  name: string;
  url: PagesSource["url"];
  version: number;
  stage: Stage;
  /** The zoom, null at Fit. */
  zoom: number | null;
  /** The page it opens at. */
  start: number;
  /** The first page's picture from the card, until its own has come. */
  cover: string | undefined;
  /** How far the tile behind an SVG reaches past it; null for a PDF. */
  room: number | null;
  /** The picture still flies in from its card. */
  busy(): boolean;
  /** The pages stand where the picture stood, which can go. */
  onUp(up: boolean): void;
  onAt(at: PagesAt): void;
  /** The ground's own handlers: a press beside a page closes, one on it drags. */
  surface: HTMLAttributes<HTMLDivElement>;
  movable: boolean;
  dragging: boolean;
  /** What stands on a page and scrolls with it, drawn over it at `at`. */
  over?: ((page: number, at: Rect) => ReactNode) | undefined;
  /** The page shown sets out from one place in the window to another. */
  onGlide?: ((way: PictureFlight) => void) | undefined;
  ref: Ref<PagesHandle>;
}

const movedBy = (r: Rect, y: number): Rect => ({ ...r, y: r.y + y });

/** To a neighbor, or back to Fit; and to a view that was asked for, as a picture goes there. */
const TURN: Pace = { duration: duration.barIn, easing: ease.travel };
const THERE = springEasing(SPRING_MORPH);

export function PdfPages(p: PdfPagesProps): ReactElement {
  const { doc, item, stage: s, zoom, url } = p;
  const box = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the stage is a new object each render.
  const strip = useMemo(
    () => stripOf(doc, s, zoom),
    [doc, zoom, s.w, s.h, s.inspector, s.left, s.margin?.side, s.margin?.foot],
  );
  const [at, setPage] = useState(p.start);
  const page = Math.min(at, doc.count);
  /** The pages in the window, first and last. */
  const [seen, setSeen] = useState<readonly [number, number]>([p.start, p.start]);
  const [loaded, setLoaded] = useState<ReadonlySet<number>>(new Set());
  const now = useRef({ strip, page, zoom });
  now.current.strip = strip;
  now.current.zoom = zoom;

  // -------------------------------------------------------------- where it is

  const [resting, setResting] = useState(true);
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onRest = useRef(() => {});
  const gliding = useRef<Animation | null>(null);
  const look = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const { strip, zoom } = now.current;
    const [top, height] = [el.scrollTop, el.clientHeight];
    const at = strip.at(top + height / 2);
    now.current.page = at;
    setPage(at);
    const a = strip.at(top);
    const b = strip.at(top + height);
    const first = strip.rect(a).y + strip.rect(a).h > top ? a : Math.min(a + 1, at);
    const last = strip.rect(b).y < top + height ? b : Math.max(b - 1, at);
    setSeen((was) => (was[0] === first && was[1] === last ? was : [first, last]));
    const r = strip.rect(at);
    p.onAt({
      page: at,
      view: { k: strip.scale(at), x: r.x - el.scrollLeft, y: r.y - top },
      between:
        gliding.current !== null || (zoom === null && Math.abs(top - strip.rest(at)) > CLOSE),
    });
    setResting(false);
    clearTimeout(rest.current);
    rest.current = setTimeout(() => onRest.current(), REST_MS);
  }, [p.onAt]);
  useEffect(() => () => clearTimeout(rest.current), []);

  /** What the layer is scaled about while it glides: the place of the page that glides. */
  const about = useRef({ x: 0, y: 0 });
  /** Where `n` is drawn in the window, on its way or not. */
  const drawn = (n: number): Rect => {
    const r = now.current.strip.rect(n);
    const [left, top] = [box.current?.scrollLeft ?? 0, box.current?.scrollTop ?? 0];
    if (!gliding.current || !layer.current) return { ...r, x: r.x - left, y: r.y - top };
    const { a: by, e: dx, f: dy } = new DOMMatrix(getComputedStyle(layer.current).transform);
    const { x, y } = about.current;
    return {
      x: x + dx + by * (r.x - x) - left,
      y: y + dy + by * (r.y - y) - top,
      w: r.w * by,
      h: r.h * by,
    };
  };
  /** Where `n` would be drawn if it lay where page `of` does: moved and as far in as that one. */
  const inPlaceOf = (of: number, n: number): Rect => {
    const [is, was, to] = [
      drawn(of),
      openingRect(sizeOf(doc, of), s),
      openingRect(sizeOf(doc, n), s),
    ];
    const by = is.w / was.w;
    return {
      x: is.x + by * (to.x - was.x),
      y: is.y + by * (to.y - was.y),
      w: by * to.w,
      h: by * to.h,
    };
  };
  /** Brings `n` from where it was drawn to where it stands. Only the drawing travels: the strip is
   * there already, so a next key or a scroll starts from the right place. */
  const { onGlide } = p;
  const glide = useCallback(
    (n: number, from: Rect, { duration, easing }: Pace = TURN) => {
      const el = box.current;
      gliding.current?.cancel();
      gliding.current = null;
      if (!el || !layer.current || prefersReducedMotion()) return;
      const r = now.current.strip.rect(n);
      const by = from.w / r.w;
      const x = from.x + el.scrollLeft - r.x;
      const y = from.y + el.scrollTop - r.y;
      if (Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(by - 1) < 1e-3) return;
      layer.current.style.transformOrigin = `${r.x}px ${r.y}px`;
      about.current = r;
      const anim = layer.current.animate(
        [
          { transform: `translate(${x}px, ${y}px) scale(${by})` },
          { transform: "translate(0px, 0px) scale(1)" },
        ],
        { duration, easing },
      );
      gliding.current = anim;
      const to = { ...r, x: r.x - el.scrollLeft, y: r.y - el.scrollTop };
      onGlide?.({ from, to, by: anim, pace: { duration, easing } });
      anim.finished.then(
        () => {
          if (gliding.current !== anim) return;
          gliding.current = null;
          look();
        },
        () => {},
      );
      look();
    },
    [look, onGlide],
  );

  /** What the next layout is to show; without it the page shown stays where it was. */
  const aim = useRef<{ page: number; view: View | null } | null>({ page: p.start, view: null });
  const last = useRef(strip);
  /** Where the strip stood when it was last heard of, the page its last step set out from, and the page
   * it last rested on. */
  const stood = useRef({ top: 0, from: p.start, rested: p.start });
  /** When the strip got its snap back, and whether a push came before WebKit knew of it: that one is
   * not snapped at all. */
  const given = useRef(Number.NEGATIVE_INFINITY);
  const owed = useRef(false);
  /** The wheel or two fingers have pushed since a push was last answered, or the strip last rested. */
  const pushed = useRef(false);
  const settle = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const { strip, zoom } = now.current;
    // A file replaced by a shorter one ends sooner.
    const to = aim.current ?? { page: Math.min(now.current.page, doc.count), view: null };
    const r = strip.rect(to.page);
    const was = last.current;
    last.current = strip;
    let [left, top] = [r.x - fitArea(s).x, strip.rest(to.page)];
    if (to.view) [left, top] = [r.x - to.view.x, r.y - to.view.y];
    else if (!aim.current && zoom !== null) {
      // The window changed: what was in the middle stays there.
      const o = was.rect(to.page);
      const middle = el.clientHeight / 2;
      top = r.y + ((el.scrollTop + middle - o.y) / o.h) * r.h - middle;
      left = el.scrollLeft;
    }
    aim.current = null;
    // The stops about the new place are not laid out yet, and a scroll is held to those that are.
    el.style.scrollSnapType = "none";
    el.scrollLeft = left;
    el.scrollTop = top;
    now.current.page = to.page;
    stood.current = { top: el.scrollTop, from: to.page, rested: to.page };
    look();
  }, [look, s, doc.count]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new strip is what moves the pages.
  useLayoutEffect(settle, [strip]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only coming to rest gives the snap back.
  useLayoutEffect(() => {
    const el = box.current;
    if (!resting || !el) return;
    const { page } = now.current;
    const held = el.style.scrollSnapType === "none";
    const off = el.scrollTop - now.current.strip.rest(page);
    if ((held || owed.current) && zoom === null && Math.abs(off) > 1) {
      // What a push had left over is seen to go. WebKit's own snap does not always see to it here.
      owed.current = false;
      aim.current = { page, view: null };
      settle();
      return glide(page, movedBy(drawn(page), -off));
    }
    owed.current = false;
    pushed.current = false;
    if (held) given.current = performance.now();
    el.style.removeProperty("scroll-snap-type");
    stood.current = { top: el.scrollTop, from: page, rested: page };
  }, [resting]);

  /**
   * A mouse's wheel at Fit in WebKit snaps twice. Whatever is laid out in the strip meanwhile, as the
   * page that comes into view is, puts it on the nearest page at once; and a tenth of a second after the
   * last push it goes on to the next page from wherever it stands by then, which is one too many. So one
   * push is answered here with one page, however far it goes: that page is seen to come as it does by the
   * keys, and nothing snaps until the strip rests.
   *
   * It was the layout if the strip stands on a page right after something was put in, before anything
   * else can have moved it; or at the scroll itself, as on a busy Mac the layout has come before that is
   * told. And a scroll that brings another page in one leap is a push, whatever comes after it: two
   * fingers take many steps to get there. But where a push had gone may be told once more after it was
   * answered: with no push since, the strip goes back to the page that answered it.
   */
  const answered = useEffectEvent((leaps: boolean) => {
    const el = box.current;
    const { strip, zoom } = now.current;
    if (!el || zoom !== null) return;
    const { top, from, rested } = stood.current;
    const by = el.scrollTop - top;
    const at = strip.at(el.scrollTop + el.clientHeight / 2);
    if (Math.abs(by) < 1 || at === rested) return;
    const leapt = leaps && from === rested && Math.abs(by) > el.clientHeight / 2;
    const held = el.style.scrollSnapType === "none";
    if (!leapt && (held || Math.abs(el.scrollTop - strip.rest(at)) > 1)) return;
    if (held && !pushed.current) {
      // The page that answered it may still be on its way: only the strip goes back.
      el.scrollTop = strip.rest(rested);
      return;
    }
    pushed.current = false;
    const to = from + Math.sign(at - from);
    const was = movedBy(drawn(to), by);
    aim.current = { page: to, view: null };
    settle();
    glide(to, was);
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new MutationObserver(() => answered(false));
    seen.observe(el, { subtree: true, childList: true, attributes: true });
    return () => seen.disconnect();
  }, []);
  const scrolled = () => {
    if (performance.now() - given.current < GIVEN_MS) owed.current = true;
    answered(true);
    const from = now.current.page;
    look();
    stood.current = { ...stood.current, from, top: box.current?.scrollTop ?? 0 };
  };

  /** How far a page is from the one shown, in px. */
  const strideTo = (n: number) =>
    Math.abs(now.current.strip.rect(n).y - now.current.strip.rect(now.current.page).y);
  const go = (to: number, quick: boolean) => {
    const from = now.current.page;
    const n = Math.min(doc.count, Math.max(1, to));
    if (n === from) return;
    // From where it is drawn now, and never from further than the neighbor's place.
    const at = drawn(n);
    const stride = strideTo(n);
    gliding.current?.cancel();
    gliding.current = null;
    aim.current = { page: n, view: null };
    settle();
    if (quick || Math.abs(n - from) > 1) return;
    const end = now.current.strip.rect(n).y - (box.current?.scrollTop ?? 0);
    glide(n, { ...at, y: end + Math.max(-stride, Math.min(stride, at.y - end)) });
  };

  useImperativeHandle(p.ref, () => ({
    turn: (dir) => go(now.current.page + dir, false),
    to: (page) => go(page, false),
    show(view, n, glides = false) {
      const away = Math.abs(n - now.current.page);
      const stands = glides && away > 1 ? inPlaceOf(now.current.page, n) : drawn(n);
      const stride = glides && away === 1 ? strideTo(n) : Number.POSITIVE_INFINITY;
      const from = { ...stands, y: Math.max(-stride, Math.min(stride, stands.y)) };
      const way = glides ? THERE : TURN;
      if (glides) {
        gliding.current?.cancel();
        gliding.current = null;
      }
      aim.current = { page: n, view };
      const same = view ? view.k === now.current.zoom : now.current.zoom === null;
      // The zoom's own layout, once it is drawn, takes it from here.
      if (same) {
        settle();
        if (glides) glide(n, from, way);
      } else if (!view || glides) landing.current = { page: n, from, way };
    },
    drawn,
    wheel(dx, dy) {
      if (now.current.zoom !== null) return box.current?.scrollBy(dx, dy);
      // At Fit one push turns one page, its momentum included.
      const w = wheeled.current;
      clearTimeout(w.over);
      w.over = setTimeout(() => {
        wheeled.current = { by: 0, turned: false };
      }, REST_MS);
      w.by += dy;
      if (w.turned || Math.abs(w.by) < PUSH) return;
      w.turned = true;
      go(now.current.page + Math.sign(w.by), false);
    },
    key(e) {
      const el = box.current;
      if (!el || doc.count === 1) return false;
      if (e.key === "Home") go(1, true);
      else if (e.key === "End") go(doc.count, true);
      else if (now.current.zoom === null) {
        const dir = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[e.key];
        if (!dir) return false;
        go(now.current.page + dir, e.repeat);
      } else {
        const view = fitArea(s).h;
        const by = {
          ArrowDown: [0, 80],
          ArrowUp: [0, -80],
          ArrowRight: [80, 0],
          ArrowLeft: [-80, 0],
          PageDown: [0, view],
          PageUp: [0, -view],
        }[e.key];
        // Pages that fit by their width leave ← and → to the view, as a tall picture does.
        if (!by || (by[0] !== 0 && el.scrollWidth <= el.clientWidth + 1)) return false;
        el.scrollBy(by[0] as number, by[1] as number);
      }
      return true;
    },
  }));
  const wheeled = useRef<{ by: number; turned: boolean; over?: ReturnType<typeof setTimeout> }>({
    by: 0,
    turned: false,
  });
  // Back at Fit the page glides to its rest: a pinch can end anywhere, between two pages too.
  const landing = useRef<{
    page: number;
    from: Rect;
    way: Pace;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: after the layout of a new zoom only.
  useLayoutEffect(() => {
    const l = landing.current;
    landing.current = null;
    if (l) glide(l.page, l.from, l.way);
  }, [strip]);

  // -------------------------------------------------------- the first moment

  // The picture flies in from the card; the pages take its place once it has landed, and one opened
  // further in once it can be drawn. A person who turns a page does not wait for either.
  const [up, setUp] = useState(false);
  const ready = p.start === 1 || loaded.has(p.start) || page !== p.start || zoom !== null;
  const { busy, onUp } = p;
  useEffect(() => {
    if (up || !ready) return;
    let frame = 0;
    const wait = () => {
      if (busy() && now.current.page === p.start && now.current.zoom === null)
        frame = requestAnimationFrame(wait);
      else setUp(true);
    };
    wait();
    return () => cancelAnimationFrame(frame);
  }, [up, ready, busy, p.start]);
  useLayoutEffect(() => {
    if (!up) return;
    onUp(true);
    return () => onUp(false);
  }, [up, onUp]);

  // Closed on another page than the first, that page fades over the picture that flies home.
  useLayoutEffect(() => {
    const el = box.current;
    const root = el?.closest<HTMLElement>(".sq-morph");
    return () => {
      const shown = el?.querySelector<HTMLElement>(".sq-pdf-page[data-shown]");
      if (!shown || !root || root.dataset.open || now.current.page === 1) return;
      const r = shown.getBoundingClientRect();
      const ghost = shown.cloneNode(true) as HTMLElement;
      ghost.removeAttribute("role");
      ghost.setAttribute("aria-hidden", "true");
      Object.assign(ghost.style, { left: `${r.x}px`, top: `${r.y}px` });
      root.append(ghost);
      ghost
        .animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: duration.crossfade,
          easing: ease.standard,
          fill: "both",
        })
        .finished.finally(() => ghost.remove());
    };
  }, []);

  // ------------------------------------------------------------ the pictures

  const dpr = screenPixels();
  const [a, b] = [Math.min(seen[0], doc.count), Math.min(seen[1], doc.count)];
  // The page shown, what else is in the window, then the neighbor on each side.
  const wanted = [page];
  for (let n = a; n <= b; n++) if (n !== page) wanted.push(n);
  for (const n of [b + 1, a - 1]) if (n >= 1 && n <= doc.count) wanted.push(n);
  const until = wanted.findIndex((n) => !loaded.has(n));
  const asked = new Set(until < 0 ? wanted : wanted.slice(0, until + 1));
  const kept = [...new Set([...wanted, ...loaded])]
    .filter((n) => n <= doc.count)
    .filter((n) => wanted.includes(n) || Math.abs(n - page) <= KEEP)
    .sort((x, y) => x - y);
  const onLoaded = useCallback((n: number, on: boolean) => {
    setLoaded((was) => {
      if (was.has(n) === on) return was;
      const next = new Set(was);
      if (on) next.add(n);
      else next.delete(n);
      return next;
    });
  }, []);

  // Both wait until nothing moves: a window being resized asks for new pictures once, and looked at
  // closely the part on screen is drawn again. The last part stays until then, stretched with its
  // page.
  const [fit, setFit] = useState(strip);
  const [parts, setParts] = useState<ReadonlyMap<number, Part>>(new Map());
  const widthOf = (n: number) => Math.min(8192, Math.max(1, Math.round(fit.rect(n).w * dpr)));
  onRest.current = () => {
    setResting(true);
    if (zoom === null) setFit(strip);
    const el = box.current;
    const next = new Map<number, Part>();
    for (let n = a; el && zoom !== null && n <= b; n++) {
      const r = strip.rect(n);
      const at = { ...r, x: r.x - el.scrollLeft, y: r.y - el.scrollTop };
      const points = pointsOf(doc, n);
      const part = partOf(points, strip.scale(n) / pageZoom(), at, s, dpr, widthOf(n));
      const src = part && url(item, n, part);
      if (src) next.set(n, { src, ...within(part, points) });
    }
    setParts(next);
  };

  // The stops stay as they are while a flick runs: only one near their end brings the next ones.
  const stops = useRef(page);
  if (resting || Math.abs(stops.current - page) > STOPS - 10) stops.current = page;
  const stopping = RESTS_ON_A_PAGE && zoom === null && doc.count > 1;
  const stopsAt: number[] = [];
  if (stopping)
    for (let n = Math.max(1, stops.current - STOPS); n <= stops.current + STOPS; n++)
      if (n <= doc.count) stopsAt.push(n);

  return (
    <div
      ref={box}
      className="sq-focus-stage sq-pdf"
      data-up={up || undefined}
      data-late={p.start > 1 || undefined}
      data-stops={stopping || undefined}
      data-movable={p.movable || undefined}
      data-dragging={p.dragging || undefined}
      tabIndex={-1}
      onScroll={scrolled}
      onWheel={() => {
        pushed.current = true;
      }}
      {...p.surface}
    >
      <div style={{ width: strip.width, height: strip.height }} />
      {stopsAt.map((n) => (
        <i key={n} className="sq-pdf-stop" style={{ top: strip.rest(n) }} />
      ))}
      <div ref={layer} className="sq-pdf-layer">
        {kept.map((n) => {
          const r = strip.rect(n);
          return (
            <PdfPage
              key={n}
              page={n}
              at={r}
              label={
                n !== page
                  ? null
                  : p.room === null
                    ? `${pageWords(n, doc.count)}, ${p.name}`
                    : p.name
              }
              room={p.room}
              cover={n === 1 ? p.cover : undefined}
              item={item}
              url={url}
              version={p.version}
              width={asked.has(n) || loaded.has(n) ? widthOf(n) : null}
              part={zoom === null ? undefined : parts.get(n)}
              onLoaded={onLoaded}
            />
          );
        })}
      </div>
      {p.over
        ? kept
            .filter((n) => n >= a && n <= b)
            .map((n) => <Fragment key={n}>{p.over?.(n, strip.rect(n))}</Fragment>)
        : null}
    </div>
  );
}

/** A part's place in its page, in hundredths, so that it is stretched with the page. */
const within = (part: PagePart, size: Size) => {
  const across = (size.w * part.scale) / 100_000;
  const down = (size.h * part.scale) / 100_000;
  return {
    left: part.x / across,
    top: part.y / down,
    width: part.w / across,
    height: part.h / down,
  };
};

interface Part {
  src: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A picture that does not come is asked for again after these: a busy Mac can be late with one. */
const AGAIN_MS = [500, 2000];
/** Said on a page that does not draw. */
const NOT_SHOWN = "This page cannot be shown here";

/** One page: its picture, and over it the part looked at closely. */
function PdfPage(p: {
  page: number;
  at: Rect;
  /** What a screen reader says; null for a page that is not the one shown. */
  label: string | null;
  room: number | null;
  cover: string | undefined;
  item: Item;
  url: PagesSource["url"];
  version: number;
  /** How many pixels wide it is asked for; null while others come first. */
  width: number | null;
  part: Part | undefined;
  onLoaded(page: number, on: boolean): void;
}): ReactElement {
  const { page, onLoaded, item, url, version, width, room } = p;
  const { id } = item;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a newer record is the same file.
  const src = useMemo(
    () => (width === null ? undefined : url(item, page, { width })),
    [url, id, page, version, width],
  );
  const whole = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLDivElement>(null);
  const place = useEffectEvent((img: HTMLImageElement) => {
    const { part } = p;
    if (!part) return;
    for (const side of ["left", "top", "width", "height"] as const)
      img.style[side] = `${part[side]}%`;
  });
  // The first page still has the card's picture when it does not draw, any other the one before. A
  // PDF that was just added has an address for its card's picture, and nothing there yet.
  const [bare, setBare] = useState<string>();
  const cover = p.cover === bare ? undefined : p.cover;
  const [failed, setFailed] = useState(false);
  const empty = failed && !cover;
  useArrival(whole, src, (how) => {
    if (how !== "late") setFailed(how === "failed" && !whole.current?.firstChild);
    // One that is late counts as come: its neighbors are not to wait for it.
    onLoaded(page, true);
  });
  useArrival(close, p.part?.src, undefined, place);
  useEffect(() => () => onLoaded(page, false), [page, onLoaded]);
  return (
    <div
      className="sq-pdf-page"
      data-shown={p.label ? "" : undefined}
      data-page={page}
      data-svg={room === null ? undefined : ""}
      style={
        {
          left: p.at.x,
          top: p.at.y,
          width: p.at.w,
          height: p.at.h,
          "--sq-tile-color": room === null ? undefined : tileOf(item.color),
          "--sq-tile-room": room === null ? undefined : `${room}px`,
        } as CSSProperties
      }
      {...(p.label
        ? { role: "img", "aria-label": empty ? `${p.label}. ${NOT_SHOWN}` : p.label }
        : { "aria-hidden": true })}
    >
      {cover ? (
        <img
          className="sq-pdf-picture"
          src={cover}
          alt=""
          draggable={false}
          // The web view would put its question mark there.
          onError={() => setBare(cover)}
        />
      ) : null}
      <div ref={whole} />
      <div ref={close} />
      {empty ? <p className="sq-pdf-failed">{NOT_SHOWN}</p> : null}
    </div>
  );
}

/**
 * Puts the picture at `src` into `into` once it is ready to be drawn, in place of the one before it,
 * so nothing flashes. One that does not come is asked for again (`late`), and in the end given up
 * (`failed`). One no longer wanted is dropped, and the host stops drawing it.
 */
function useArrival(
  into: { readonly current: HTMLElement | null },
  src: string | undefined,
  done?: (how: "drawn" | "late" | "failed") => void,
  place?: (img: HTMLImageElement) => void,
): void {
  const said = useEffectEvent((how: "drawn" | "late" | "failed") => done?.(how));
  const placed = useEffectEvent((img: HTMLImageElement) => place?.(img));
  useEffect(() => {
    if (!src) {
      into.current?.replaceChildren();
      return;
    }
    let coming: HTMLImageElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const ask = (waits: readonly number[]) => {
      const img = new Image();
      coming = img;
      img.className = "sq-pdf-picture";
      img.alt = "";
      img.draggable = false;
      // The app serves pictures from an address of their own; a color is picked from this one.
      img.crossOrigin = "anonymous";
      img.src = src;
      placed(img);
      img.decode().then(
        () => {
          if (gone) return;
          coming = null;
          into.current?.replaceChildren(img);
          said("drawn");
        },
        () => {
          if (gone) return;
          const [wait, ...rest] = waits;
          if (wait !== undefined) timer = setTimeout(ask, wait, rest);
          said(wait === undefined ? "failed" : "late");
        },
      );
    };
    ask(AGAIN_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
      coming?.removeAttribute("src");
    };
  }, [src, into]);
}

export const pageWords = (page: number, count: number): string =>
  `Page ${pageNumber(page)} of ${pageNumber(count)}`;
