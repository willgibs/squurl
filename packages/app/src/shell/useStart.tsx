// When the start (Start.tsx) shows, and how it goes. It stands over the library's page while All is
// empty. Behind it the grid is already in its place, hidden, so whatever comes first, the samples
// or a first save, is laid out and its pictures drawn before anyone sees it; only then does the
// start go, in one step: the sidebar and the toolbar arrive, and the pictures come to their places
// from where they were (the samples from the window's foot, a dropped picture from the pointer).
// Nothing in the window is measured or moved again.
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { LibrarySnapshot, LibraryStore } from "@squurl/data";
import { SPRING_ENTER } from "@squurl/tokens";
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { GridHandle, Rect } from "../grid/index.ts";
import type { HostServices } from "../host.ts";
import { usePart } from "../lazy.ts";
import { focusIsFree } from "./focus.ts";
import { focusGridAfter } from "./gridFocus.ts";
import { isStart, narrowed } from "./LibraryPage.tsx";
import type { MediaOf } from "./media.ts";
import { startPart } from "./parts.ts";
import type { FirstPictures, StartExit, StartWays } from "./Start.tsx";
import type { LibraryRows } from "./useLibraryRows.ts";
import type { LibraryView } from "./useLibraryView.ts";
import { useOwnFiles } from "./useOwnFiles.ts";
import type { SampleRun } from "./useSampleLibrary.ts";
import type { CardSize } from "./views.ts";

/**
 * The longest the start waits for what comes to be drawn, ms: then it goes, and they fade in. After
 * `saves`, whole folders need only half of what is in view; a busy Mac takes longer over that, and
 * nobody is to see empty cards rise.
 */
const PATIENCE = { samples: 1200, saves: 2500, folders: 6000 } as const;
/** First saves up to this many are shown from their own files (useOwnFiles.ts). */
const FEW = 4;
/** The start is out of the page this long after it goes, ms: when its last part has gone. */
const GONE = 400;
/** What is away while the start has the whole window (start.css, `data-start="whole"`). */
const LEAVING = ".sq-shell-rail, .sq-shell-rail-hidden, .sq-shell-toolbar > :not(:last-child)";
/**
 * The very first save of all, about a second: it stands large where the words were until it has
 * been recognized, then travels, and the window arrives round it (start.css, `data-first`). It
 * happens once, so it takes its time; anything the person does ends it (`cutShort`).
 */
const FIRST_SAVE = {
  entrance: { spring: { stiffness: 200, damping: 28 }, fade: true, delay: 420 },
  gone: 1050,
} as const;
/**
 * Whole folders into an empty library: their first pictures rise from under the window's foot, as the
 * samples did, once those have gone down. Slow enough to be watched, and settled without a bounce; the
 * next part of them, which is there within a second, waits for its end. The sidebar and the toolbar
 * come in the same movement (start.css).
 */
const FIRST_FOLDERS = {
  entrance: { spring: { stiffness: 190, damping: 27 }, fade: true, delay: 180, whole: true },
  gone: 920,
} as const;

type Phase =
  | "away"
  /** It shows. */
  | "here"
  /** It shows, and what comes in its place is on its way behind it. */
  | "held"
  /** What came shows, and the start's own parts are leaving. */
  | "going";

export interface StartRun {
  /** The start shows, or what comes after it is not drawn yet. */
  showing: boolean;
  /** All holds nothing, and whether the start is what shows there is not known yet, or it is not here. */
  undecided: boolean;
  /** Its button stands at the window's foot, where the toasts are. */
  button: boolean;
  /** The sidebar and the toolbar's controls are away. */
  whole: boolean;
  /** The host's pictures, or a first save's own file (useOwnFiles.ts). */
  mediaOf: MediaOf;
  /** For the shell's root: what hides behind the start, and what arrives as it goes. */
  attributes: Record<`data-start${string}`, string | undefined>;
  layer: ReactElement | null;
}

export function useStart(o: {
  view: LibraryView;
  rows: LibraryRows;
  snap: LibrarySnapshot | null;
  error: unknown;
  samples: SampleRun;
  client: CoreClient;
  host: HostServices;
  store: LibraryStore | null;
  mediaOf: MediaOf;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  columns: number;
  size: CardSize;
  /** The sidebar has something to say, as far as is known: the window waits for no answer to this. */
  note: boolean;
  /** The first screen is drawn, and the parts fetched after it are here. */
  drawn: boolean;
  ways: Omit<StartWays, "onSamples">;
}): StartRun {
  const { view, rows, snap, samples, grid, note, drawn } = o;
  const info = snap?.info;
  // The rows can say so before the counts do, as a last save goes to the Trash: wait for both.
  const nothing = !o.error && isStart(view, rows.status);
  const empty = nothing && info?.itemCount === 0;
  const { total } = rows.status;
  const [phase, setPhase] = useState<Phase>("away");
  const [exit, setExit] = useState<StartExit>("leave");
  /** What the window arrives round, when that takes its time (start.css). */
  const [round, setRound] = useState<"" | "first-save" | "folders">("");
  // It came back over a window that showed the sidebar, which then leaves.
  const [back, setBack] = useState(false);
  const standing = phase === "here" || phase === "held";
  const coming = !o.error && view.mode === "library" && view.view === "all" && !narrowed(view);
  // Another save, as the first one lands, ends that at once.
  const [landed, setLanded] = useState(0);
  const another = phase === "going" && exit === "land" && total !== landed;
  const now: Phase = empty
    ? "here"
    : standing
      ? coming
        ? "held"
        : "going"
      : another
        ? "away"
        : phase;
  // Asked for as soon as the library is known to be empty: the first screen waits for it.
  const part = usePart(startPart, info?.itemCount === 0 || now !== "away");
  const own = useOwnFiles(o);
  if (now !== phase) {
    if (now === "held") {
      const saves = samples.session ? [] : (rows.items?.rows() ?? []);
      own.show(saves.length > FEW ? [] : saves.map(([id]) => id));
    }
    setPhase(now);
    if (now === "here" && !standing) setBack(drawn);
    if (now === "going") {
      setExit("leave");
      setRound("");
    }
  }
  // The sidebar stays while it has something to show; kept as it was once a save has come.
  const bare =
    !note &&
    info?.trashCount === 0 &&
    info.hiddenCount === 0 &&
    (snap?.collections.length ?? 0) === 0;
  const [whole, setWhole] = useState(bare);
  if (now === "here" && whole !== bare) setWhole(bare);
  // Nothing was ever saved, as far as the library can tell.
  const unused = info?.trashCount === 0 && info.hiddenCount === 0;
  const [first, setFirst] = useState(unused);
  if (now === "here" && first !== unused) setFirst(unused);

  // The samples' first pictures, asked for once the window has drawn, from a core that then waits
  // to be opened. They stay through a visit to the samples, so they are there when it ends.
  const [pictures, setPictures] = useState<FirstPictures | null>();
  const { prepare, letGo, offered } = samples;
  const wanted = offered && drawn && now === "here" ? part : null;
  const sort = view.stored;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    prepare()
      .then((session) => session && wanted.firstPictures(session, sort))
      .then(
        (read) => live && setPictures(read),
        () => live && setPictures(null),
      );
    return () => {
      live = false;
    };
  }, [wanted, prepare, sort]);
  useEffect(() => {
    if (now === "away") letGo();
  }, [now, letGo]);

  const layer = useRef<HTMLElement>(null);
  const places = useRef<() => Map<ItemID, Rect>>(null);
  // Where a drop fell: the picture it brings comes from there.
  const dropped = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (now !== "here") return;
    dropped.current = null;
    const onDrop = (e: DragEvent) => {
      dropped.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener("drop", onDrop, true);
    return () => window.removeEventListener("drop", onDrop, true);
  }, [now]);

  const go = useEffectEvent(() => {
    const ctl = grid.current?.controller;
    const lifted = samples.session !== null;
    const many = !lifted && (ctl?.visible.length ?? 0) > FEW;
    const from =
      (lifted
        ? places.current?.()
        : many
          ? part?.rising(ctl)
          : part?.landing(ctl, dropped.current, first)) ?? new Map<ItemID, Rect>();
    const focus = lifted || layer.current?.contains(document.activeElement);
    flushSync(() => {
      setExit(lifted ? "lift" : "land");
      setRound(many ? "folders" : first && !lifted ? "first-save" : "");
      setLanded(total);
      setPhase("going");
    });
    if (lifted) ctl?.enter(from, { spring: SPRING_ENTER });
    else if (many) ctl?.enter(from, FIRST_FOLDERS.entrance);
    else if (first) ctl?.enter(from, FIRST_SAVE.entrance);
    else ctl?.enter(from, { spring: SPRING_ENTER, fade: true });
    // What had the focus goes with the start; a Return still held on it opens no card.
    if (focus) focusGridAfter(grid);
  });
  // A first save holds nobody up: a key, a press or a scroll puts everything in its place, and
  // then does what it does.
  const arriving =
    (now === "held" && samples.session === null) || (now === "going" && exit === "land");
  const cutShort = useEffectEvent(() => {
    const focus = layer.current?.contains(document.activeElement);
    grid.current?.controller.endEntrance();
    flushSync(() => setPhase("away"));
    if (focus) focusGridAfter(grid);
  });
  useEffect(() => {
    if (!arriving) return;
    const end = (e: Event) => {
      if (e instanceof KeyboardEvent && e.repeat) return;
      // The line of a move is there already: put aside now, it would move from under the press.
      if (e.target instanceof Element && e.target.closest(".sq-move-line")) return;
      cutShort();
    };
    const does = ["keydown", "pointerdown", "wheel"] as const;
    for (const type of does) window.addEventListener(type, end, { capture: true, passive: true });
    return () => {
      for (const type of does) window.removeEventListener(type, end, { capture: true });
    };
  }, [arriving]);
  useEffect(() => {
    if (now !== "held") return;
    const patience = arriving ? PATIENCE.saves : PATIENCE.samples;
    let frame = 0;
    let began = 0;
    // Frames, not a timer: in a window nobody sees, it waits until someone does.
    const look = (t: number) => {
      began ||= t;
      const waited = t - began;
      const many = arriving && (grid.current?.controller.visible.length ?? 0) > FEW;
      const most = many ? PATIENCE.folders : patience;
      if (waited > most || part?.cardsDrawn(grid.current, waited > patience ? 0.5 : 1)) go();
      else frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [now, grid, arriving, part]);
  useEffect(() => {
    if (now !== "going") return;
    const timer = setTimeout(
      () => {
        if (exit === "land") grid.current?.controller.endEntrance();
        setPhase("away");
      },
      round === "folders" ? FIRST_FOLDERS.gone : round ? FIRST_SAVE.gone : GONE,
    );
    return () => clearTimeout(timer);
  }, [now, exit, round, grid]);

  // The control that brought the start back (Leave) goes with the sidebar: the focus comes along,
  // also from the sidebar's foot, which took it over and is seen for a moment more as it leaves.
  useLayoutEffect(() => {
    if (now !== "here" || !back) return;
    const frame = requestAnimationFrame(() => {
      if (focusIsFree(whole ? LEAVING : undefined)) layer.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [now, back, whole]);

  const showing = now === "here" || now === "held";
  return {
    showing,
    undecided: nothing && (!empty || !part),
    button: now === "here" && offered,
    mediaOf: own.mediaOf,
    whole: showing && whole,
    attributes: {
      "data-start": showing ? (whole ? "whole" : "beside") : undefined,
      "data-start-back": showing && whole && back ? "" : undefined,
      "data-start-gone": now === "going" && whole ? round : undefined,
    },
    layer:
      now === "away" || !part ? null : (
        <part.Start
          ref={layer}
          places={places}
          ways={{ ...o.ways, onSamples: offered ? samples.open : undefined }}
          pictures={pictures}
          columns={o.columns}
          size={o.size}
          whole={whole}
          saved={now === "held" && samples.session === null}
          first={first}
          exit={showing ? null : exit}
        />
      ),
  };
}
