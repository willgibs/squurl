// One thing of what is played: it is made ready out of sight, comes in, stands for its time, and goes. A
// picture or a video at its place in the window, a page that travels up through it, or a note or a link
// set as the open view sets it. How long it stands is its own affair: it says when its time is over.
import type { Item } from "@squurl/api/types";
import { tileOf } from "@squurl/data";
import {
  type CSSProperties,
  type ReactElement,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PictureRect } from "../../grid/layout.ts";
import { isSvg } from "../details.ts";
import { LinkPage, NotePage } from "../FocusPage.tsx";
import { pageText } from "../focusPage.ts";
import { spokenLabel } from "../labels.ts";
import type { MediaOf } from "../media.ts";
import type { CardSize, Pace } from "../views.ts";
import { MANY_PIXELS, ownSize, type Size } from "../zoom.ts";
import { type Change, comeIn, fadeTo, fly, goOut } from "./change.ts";
import { Clock, pictureTime, playsAgain, readingTime, travelEasing, travelOf } from "./clock.ts";
import { groundOf, ownColor } from "./ground.ts";
import { driftOf, placeOf } from "./place.ts";

/** The ground's own way in as Play begins, and out as it ends. */
const OPENS_MS = 420;
const ENDS_MS = 260;
/** A note of so many letters is set as large as a title. */
const FEW_LETTERS = 90;
/** With less motion one fades into the other in so long. */
export const STILL_CHANGE_MS = 320;

export type Phase = "comes" | "stands" | "leaves" | "home";

export interface ThingProps {
  item: Item;
  phase: Phase;
  /** How it comes and goes: from the one before it, or `null` as the first, from its card or nowhere. */
  change: Change | null;
  /** Its card, for the first as it comes, and for the last as it goes home; null for none in sight. */
  card: PictureRect | null;
  /** Play ends: every ground goes. */
  ending: boolean;
  pace: Pace;
  running: boolean;
  still: boolean;
  view: Size;
  mediaOf: MediaOf;
  size: CardSize;
  onReady(): void;
  /** There is nothing to see of it. */
  onFailed(): void;
  onDone(): void;
  onGone(): void;
}

const isLink = (item: Item): boolean => item.kind === "url" || item.kind === "post";
/** It is set as type: a note, or a link of whose page there is no picture. Nothing of it can fly. */
export const isWords = (item: Item): boolean =>
  item.kind === "note" || (isLink(item) && !(item.width > 0));

/** As the size of a picture it is given in the window; a PDF's page and an SVG have no pixels. */
function sizeOf(item: Item, loaded: Size | null): Size | null {
  const { width: w, height: h, pageCount } = item;
  const size = w > 0 && h > 0 ? { w, h } : loaded;
  if (!size) return null;
  const drawn = isSvg(item) || pageCount !== undefined;
  return ownSize(drawn ? { ...size, paper: { most: 1, pages: pageCount ?? 1 } } : size);
}

export function Thing(p: ThingProps): ReactElement {
  const { item, phase, pace, running, still, view, mediaOf } = p;
  const ground = useRef<HTMLDivElement>(null);
  const way = useRef<HTMLDivElement>(null);
  const moves = useRef<HTMLDivElement>(null);
  const full = useRef<HTMLImageElement>(null);
  const near = useRef<HTMLImageElement>(null);
  const film = useRef<HTMLVideoElement>(null);
  const [loaded, setLoaded] = useState<Size | null>(null);
  const [sharp, setSharp] = useState(false);
  const [lost, setLost] = useState(false);

  const words = isWords(item) || lost;
  const page = words ? pageText(item) : null;
  const plays = !words && !still ? mediaOf(item, "play") : undefined;
  const video = item.kind === "video" ? plays : undefined;
  const moving = item.kind === "gif" ? plays : undefined;
  const nearSrc = words ? undefined : mediaOf(item, "card", p.size);
  // Of a very large picture its preview is enough here, and takes a fraction of the memory.
  const use = item.width * item.height > MANY_PIXELS / 2 ? "board" : "focus";
  const fullSrc = words ? undefined : (moving ?? mediaOf(item, use) ?? nearSrc);
  const [filmed, setFilmed] = useState(false);

  // ------------------------------------------------------------- made ready

  const ready = useEffectEvent(() => p.onReady());
  const fail = useEffectEvent(() => {
    if (isLink(item)) setLost(true);
    else p.onFailed();
  });
  useEffect(() => {
    if (words) {
      ready();
      return;
    }
    let gone = false;
    const has = async (img: HTMLImageElement | null): Promise<boolean> => {
      if (!img?.getAttribute("src")) return false;
      // One too large to be decoded ahead can still be drawn.
      await img.decode().catch(() => {});
      return img.naturalWidth > 0;
    };
    void (async () => {
      const best = await has(full.current);
      const any = best || (await has(near.current));
      if (gone) return;
      if (!any) return fail();
      const img = best ? full.current : near.current;
      if (img) setLoaded({ w: img.naturalWidth, h: img.naturalHeight });
      setSharp(best);
      ready();
    })();
    return () => {
      gone = true;
    };
  }, [words]);

  // ----------------------------------------------------- where, and how long

  const natural = useMemo(() => sizeOf(item, loaded), [item, loaded]);
  const place = useMemo(
    () => (natural && !words ? placeOf(natural, view) : null),
    [natural, words, view],
  );
  // A note longer than the window travels through it too.
  const [over, setOver] = useState(0);
  useLayoutEffect(() => {
    if (words) setOver(Math.max(0, (moves.current?.scrollHeight ?? 0) - view.h));
  }, [words, view]);
  const letters = item.kind === "note" ? (item.note?.length ?? 0) : 0;
  const far = still ? 0 : (place?.travel ?? over);
  const travel = far > 0 ? travelOf(pace, far, view.h) : null;
  const total = travel?.total ?? (letters ? readingTime(pace, letters) : pictureTime(pace));

  // ---------------------------------------------------- it comes and it goes

  const enter = useEffectEvent(() => {
    const [g, w] = [ground.current, way.current];
    if (!g || !w) return;
    const { change, card } = p;
    const [ms, easing] = change ? [change.ms, "ease-in-out"] : [OPENS_MS, "ease-out"];
    g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing, fill: "both" });
    if (change) comeIn(w, change);
    else if (card && place && !still) fly(w, card, place, place);
    else w.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, fill: "both" });
  });
  const gone = useEffectEvent(() => p.onGone());
  /** Out of sight in so many ms, or as the way ends. */
  const leave = useEffectEvent((w: HTMLElement): Animation | number => {
    if (phase === "leaves" && !p.ending && p.change) {
      goOut(w, p.change);
      // It stays for as long as the next one's ground takes to cover its own.
      return p.change.ms;
    }
    // Home: from where it is seen, drifted or halfway up a page.
    const at = moves.current?.getBoundingClientRect();
    if (phase !== "home" || !p.card || !place || !at || still) return fadeTo(w, 0, ENDS_MS);
    for (const a of moves.current?.getAnimations() ?? []) a.cancel();
    return fly(w, { x: at.x, y: at.y, w: at.width, h: at.height }, p.card, place);
  });
  const isIn = phase !== "comes";
  // The first may still have to learn how large it is.
  const placed = words || place !== null;
  useLayoutEffect(() => {
    if (isIn && placed) enter();
  }, [isIn, placed]);
  const isOut = phase === "leaves" || phase === "home";
  const { ending } = p;
  useLayoutEffect(() => {
    if (ending && ground.current) fadeTo(ground.current, 0, ENDS_MS);
    const by = isOut && way.current ? leave(way.current) : null;
    if (by === null) return;
    let live = true;
    const over = () => live && gone();
    const timer = typeof by === "number" ? setTimeout(over, by) : undefined;
    if (typeof by !== "number") by.finished.then(over, () => {});
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [isOut, ending]);

  // -------------------------------------------------------- while it stands

  const stands = phase === "stands" && placed;
  const clock = useRef<Clock | null>(null);
  const motion = useRef<{ by: Animation; made: number } | null>(null);
  const drifts = !still && !words && far === 0 && !video && !moving;
  const setOut = useEffectEvent(() => {
    const el = moves.current;
    if (!el) return;
    clock.current ??= new Clock(total);
    motion.current?.by.cancel();
    motion.current = null;
    if (!travel && !drifts) return;
    // It drifts on while it gives way, so its way is a little longer than its time.
    const made = travel ? total : total + 4000;
    const by = el.animate(
      travel
        ? [{ transform: "translateY(0)" }, { transform: `translateY(${-far}px)` }]
        : [{ transform: "translateX(0)" }, { transform: `translateX(${-driftOf(view)}px)` }],
      { duration: made, easing: travel ? travelEasing(travel) : "linear", fill: "both" },
    );
    by.currentTime = clock.current.part * total;
    by.pause();
    motion.current = { by, made: total };
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: another place is another way.
  useLayoutEffect(() => {
    if (stands) setOut();
  }, [stands, place, over, still]);

  const done = useEffectEvent(() => p.onDone());
  const filming = video !== undefined && filmed;
  useEffect(() => {
    const [c, m] = [clock.current, motion.current];
    if (!stands || !c) return;
    c.last(total);
    if (m) m.by.playbackRate = m.made / total;
    if (!running) {
      m?.by.pause();
      return;
    }
    // Nothing stops it as it leaves: it drifts on until it is gone.
    m?.by.play();
    if (filming) return;
    c.go();
    const timer = setTimeout(() => done(), c.left);
    return () => {
      clearTimeout(timer);
      c.stop();
    };
  }, [stands, running, total, filming]);

  const played = useRef(0);
  useEffect(() => {
    const v = film.current;
    if (!v || !stands) return;
    if (running) v.play().catch(() => setFilmed(false));
    else v.pause();
  }, [stands, running]);
  useEffect(() => {
    const v = film.current;
    if (!v || !video) return;
    // Leaving frees the decoder and the loader.
    return () => {
      v.pause();
      v.removeAttribute("src");
      v.load();
    };
  }, [video]);

  const color = words ? undefined : ownColor(item);
  const tile = words ? undefined : tileOf(item.color);
  return (
    <div className="sq-play-thing" data-phase={phase} aria-hidden={phase !== "stands" || undefined}>
      <div
        ref={ground}
        className="sq-play-ground"
        data-plain={color === undefined ? "" : undefined}
        style={(color === undefined ? undefined : groundOf(color)) as CSSProperties}
      />
      <div
        ref={way}
        className="sq-play-way"
        data-words={words ? "" : undefined}
        data-tile={tile ? "" : undefined}
        style={
          {
            ...(place && { left: place.x, top: place.y, width: place.w, height: place.h }),
            ...(tile && { "--sq-tile-color": tile }),
          } as CSSProperties
        }
      >
        <div ref={moves} className="sq-play-moves">
          {page?.kind === "note" ? (
            <div
              className="sq-focus-page-scroll"
              data-kind="note"
              data-few={letters <= FEW_LETTERS ? "" : undefined}
            >
              <NotePage page={page} alone />
            </div>
          ) : page?.kind === "link" ? (
            <div className="sq-focus-page-scroll" data-kind="link" inert>
              <LinkPage page={page} alone onOpen={() => {}} />
            </div>
          ) : (
            <>
              {nearSrc ? <img ref={near} src={nearSrc} alt="" draggable={false} /> : null}
              {fullSrc ? (
                <img
                  ref={full}
                  src={fullSrc}
                  alt={spokenLabel(item)}
                  draggable={false}
                  data-waits={sharp ? undefined : ""}
                />
              ) : null}
              {video ? (
                <video
                  ref={film}
                  src={video}
                  muted
                  playsInline
                  preload="auto"
                  disablePictureInPicture
                  data-waits={filmed ? undefined : ""}
                  onPlaying={() => setFilmed(true)}
                  onError={() => setFilmed(false)}
                  onEnded={(e) => {
                    const v = e.currentTarget;
                    played.current += v.duration * 1000;
                    if (!playsAgain(pace, played.current)) return done();
                    v.currentTime = 0;
                    v.play().catch(() => done());
                  }}
                />
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
