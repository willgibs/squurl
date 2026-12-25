// Rediscover as the window knows it: whether the place is open, what it shows, and how the stage
// goes through it. It lies over whatever was there, which stays as it was: leaving puts the person
// back. The rule (@squurl/data's Rediscover), its page and its line come with their own chunk.
//
// The stage follows the rule: a key moves the rule, and the save it then holds is shown. So one
// that is chosen late, put back with Undo or replaced because it was deleted needs no other path.
import type { Item, ItemID } from "@squurl/api/types";
import type { LibraryStore, Rediscover, RediscoverSnapshot } from "@squurl/data";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { MorphHost } from "../grid/morph.ts";
import { usePart } from "../lazy.ts";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import { focusIsFree } from "../shell/focus.ts";
import { useEvent } from "../shell/hooks.ts";
import { isMeta, isSliderStep, isTextField } from "../shell/keys.ts";
import { cleanName, itemName, spokenLabel } from "../shell/labels.ts";
import type { MediaOf } from "../shell/media.ts";
import { rediscoverPart } from "../shell/parts.ts";
import type { InspectorPlacing } from "../shell/useInspectorPlace.ts";
import type { Act } from "../shell/useItemActions.ts";
import type { SearchClockOptions } from "../shell/useSearchConditions.tsx";
import type { Stage, Way } from "../shell/useStage.ts";
import type { Leaving } from "./travel.ts";

/** What the line and the controls take from the picture's room (rediscover.css). */
export const FRAME = { margin: { foot: 108 } };

export interface RediscoverPlace {
  /** The place is open. */
  on: boolean;
  /**
   * Its row stands in the sidebar: from the first frame where there was something to rediscover the
   * last time, else once something is old enough. It never goes while the window is open. Undefined
   * until that is known.
   */
  row: boolean | undefined;
  /** It takes the whole window. A library too young keeps its rail: there is nothing to look at. */
  whole: boolean;
  open(): void;
  leave(): void;
  /** Null until its part and today's set are here. */
  snap: RediscoverSnapshot | null;
  /** "Another Seven". */
  another(): void;
  /** Opens one of those lying together at the end in the focused view, which goes through them. */
  openFromEnd(id: ItemID): void;
  /**
   * The stage goes, or went last, through the day's set: the place's own line and buttons stand
   * around it, also while it closes.
   */
  steps: boolean;
  /** The save has the focused view's label beside it, in place of the line (Command-I). */
  labelled: boolean;
  toggleLabel(): void;
  /** Moves the save on the stage to the Trash and goes on. */
  trash(): Promise<void>;
  /** Takes a key pressed while the place is open; false for one that is not its own. */
  key(e: KeyboardEvent): boolean;
  /** Where the saves of the end stand. The page gives it while it draws them. */
  tiles: RefObject<MorphHost<ItemID> | null>;
}

const NEVER = () => () => {};
const NOTHING = () => null;

export function useRediscover(o: {
  store: LibraryStore | null;
  /** The library's id, which its days are kept under; undefined until it has loaded. */
  libraryId: string | undefined;
  /** False for the samples: what was seen of them is not kept. */
  keep: boolean;
  stage: Stage;
  mediaOf: MediaOf;
  act: Act;
  /** The Inspector, which is the label Command-I brings. */
  inspector: InspectorPlacing;
  /** Goes up each time the window goes somewhere: the place makes way. */
  visits: number;
  /** The first screen is drawn, and what follows it is here. */
  settled: boolean;
  /** Puts the focus back when what had it before is gone. */
  focusGrid(): void;
  clock?: SearchClockOptions | undefined;
}): RediscoverPlace {
  const { store, libraryId, stage, mediaOf, clock } = o;
  const [on, setOn] = useState(false);
  // What the person came to it with stays: the store follows the library from the first visit on.
  const [visited, setVisited] = useState(false);
  const part = usePart(rediscoverPart, visited || o.settled);

  // --------------------------------------------------------------- the rule

  const [stored, setStored] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.rediscover, libraryId ?? ""), [libraryId]),
  );
  const { keep } = o;
  const read = useEvent(() => (keep ? stored : null));
  const write = useEvent((kept: typeof stored) => keep && setStored(kept));
  const now = useEvent(() => ({ ...clock, now: clock?.now?.() ?? new Date() }));
  const [had, setHad] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.rediscoverRow, libraryId ?? ""), [libraryId]),
  );
  // What this window was told of which library, a row that once stood there included.
  const [told, setTold] = useState<{ of: string | undefined; row: boolean }>();
  const onOld = useEvent((some: boolean | null) => {
    setTold({ of: libraryId, row: some || had || (told?.of === libraryId && told?.row === true) });
    if (keep && some !== null && some !== had) setHad(some);
  });
  useEffect(
    () => (store && libraryId ? part?.whenOld(store, now, onOld) : undefined),
    [store, libraryId, part, now, onOld],
  );
  const row = had || (told?.of === libraryId ? told?.row : undefined);
  const [rule, setRule] = useState<Rediscover | null>(null);
  useEffect(() => {
    if (!visited || !store || !libraryId || !part) return;
    const memory = { read, write };
    // Whole, for a screen reader; the line shortens it to its room (RediscoverAround.tsx).
    const nameOf = (item: Item) => cleanName(itemName(item));
    const made = new part.Rediscover(store, { memory, now, nameOf });
    setRule(made);
    return () => {
      made.dispose();
      setRule(null);
    };
  }, [visited, store, libraryId, part, read, write, now]);
  const snap = useSyncExternalStore(rule?.subscribe ?? NEVER, rule?.getSnapshot ?? NOTHING);
  useEffect(() => {
    if (on) rule?.open();
  }, [on, rule]);
  // The window is active again: past midnight a set that was finished makes way for the new day's.
  useEffect(() => {
    if (!on || !rule) return;
    const wake = () => rule.wake();
    window.addEventListener("focus", wake);
    return () => window.removeEventListener("focus", wake);
  }, [on, rule]);

  // --------------------------------------------------------------- the stage

  const tiles = useRef<MorphHost<ItemID> | null>(null);
  // What stood on the stage as a step was taken, for the next one to come from (travel.ts).
  const leaving = useRef<Leaving | null>(null);
  const { shown, show, close, open: openStage, morph } = stage;
  const back = useRef<Element | null>(null);
  const isOn = useRef(false);

  // The day goes on in either: the line alone, or the whole label with the focused view's controls.
  const [labelled, setLabelled] = useState(false);
  const isLabelled = useRef(false);
  const label = useCallback((next: boolean) => {
    isLabelled.current = next;
    setLabelled(next);
  }, []);
  const { showOnce } = o.inspector;
  const toggleLabel = useCallback(() => {
    if (!isLabelled.current) showOnce();
    label(!isLabelled.current);
  }, [label, showOnce]);

  const leave = useCallback(() => {
    if (!isOn.current) return;
    isOn.current = false;
    setOn(false);
    label(false);
    if (shown()) close();
  }, [shown, close, label]);

  const way = useMemo<Way>(() => {
    const at = () => rule?.getSnapshot() ?? null;
    // Kept while the next one is still looked for.
    let place = { index: 0, count: 1, more: true };
    return {
      step(_id, dir) {
        const image = morph.current?.image;
        const { current } = at() ?? {};
        leaving.current = part && image && current ? part.leavingFrom(image, current) : null;
        if (dir === 1) rule?.next();
        else if (dir === -1) rule?.back();
        // The stage follows what the rule then holds.
        return null;
      },
      place: () => {
        const { current, of = 1 } = at() ?? {};
        // After the last one comes the end.
        if (current) place = { index: current.number - 1, count: of, more: true };
        return place;
      },
      has: () => true,
      frame: () => (isLabelled.current ? undefined : FRAME),
      // From and to its place at the end; while the set goes on there is none, and it fades.
      cards: () => (shown() === null || at()?.end ? tiles.current : null),
      label: (item) => {
        const { current } = at() ?? {};
        const line = current?.id === item.id ? current.line : "";
        return line ? `${spokenLabel(item)}. ${line}` : spokenLabel(item);
      },
      // At the end the stage closes onto it. Closed by the person half way, the place is left.
      closed: () => {
        if (!at()?.end) leave();
      },
    };
  }, [part, rule, morph, shown, leave]);
  const steps = stage.way === way;

  const save = snap?.current ?? null;
  const end = snap?.end ?? null;
  useLayoutEffect(() => {
    if (!on) return;
    if (save?.item) {
      if (shown() === save.id) return;
      if (shown() === null) {
        openStage(save.id, { way, known: save.item });
        return;
      }
      show(save.id, save.item);
      const image = morph.current?.image;
      const from = leaving.current;
      leaving.current = null;
      if (image && from) part?.travel(image, from, save);
    } else if (end && steps && shown()) {
      label(false);
      close();
    }
  }, [on, save, end, steps, way, part, shown, show, close, label, openStage, morph]);

  // The next two are fetched and decoded, so a step never waits for its picture.
  const ahead = snap?.ahead;
  const fetched = useRef<HTMLImageElement[]>([]);
  useEffect(() => {
    if (!on) return;
    fetched.current = (ahead ?? []).slice(0, 2).flatMap((item) => {
      const src = mediaOf(item, "focus") ?? mediaOf(item, "card");
      if (!src) return [];
      const img = new Image();
      img.src = src;
      img.decode().catch(() => {});
      return [img];
    });
  }, [on, ahead, mediaOf]);

  // --------------------------------------------------------- coming and going

  const open = useCallback(() => {
    if (isOn.current) return;
    isOn.current = true;
    back.current = document.activeElement;
    // An open focused view makes way: this is another place.
    if (shown()) close();
    setVisited(true);
    setOn(true);
  }, [shown, close]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a visit elsewhere is what leaves.
  useEffect(() => leave(), [o.visits, leave]);

  // The focus goes back to what had it, once that can take it again (useWholeWindow.ts).
  const focusBack = useEvent(() => {
    const was = back.current;
    back.current = null;
    if (!focusIsFree(".sq-morph, .sq-rediscover")) return;
    if (was instanceof HTMLElement && was !== document.body && was.isConnected)
      was.focus({ preventScroll: true });
    else o.focusGrid();
  });
  const wasOn = useRef(false);
  useEffect(() => {
    // Once React is done: the grid draws at once as it takes the focus, which it cannot in here.
    if (wasOn.current && !on) queueMicrotask(focusBack);
    wasOn.current = on;
  }, [on, focusBack]);

  // ----------------------------------------------------------------- the end

  const items = end?.items;
  const among = useRef<readonly Item[]>([]);
  if (items) among.current = items;
  const together = useMemo<Way>(() => {
    const index = (id: ItemID) => among.current.findIndex((i) => i.id === id);
    return {
      step: (id, dir) =>
        typeof dir === "number" ? (among.current[index(id) + dir]?.id ?? null) : null,
      place: (id) => ({ index: Math.max(0, index(id)), count: among.current.length }),
      has: (id) => index(id) >= 0,
      record: (id) => among.current[index(id)],
      cards: () => tiles.current,
    };
  }, []);
  const openFromEnd = useCallback(
    (id: ItemID) => openStage(id, { way: together }),
    [openStage, together],
  );
  const another = useCallback(() => rule?.another(), [rule]);

  // ---------------------------------------------------------------- its keys

  const { act } = o;
  const trashing = useRef(false);
  const trash = async () => {
    const id = shown();
    if (!id || trashing.current) return;
    trashing.current = true;
    try {
      // It goes on once the core has it; refused, the save stays and the toast says why.
      if ((await act({ kind: "trash" }, [id])) && rule?.getSnapshot().current?.id === id)
        rule.next();
    } finally {
      trashing.current = false;
    }
  };
  const young = snap?.young != null;
  const key = (e: KeyboardEvent): boolean => {
    if (!on || isSliderStep(e)) return false;
    if (steps && shown() && isMeta(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "i") {
      if (!e.repeat) toggleLabel();
      return true;
    }
    // The window's own keys (Find, Undo) stay the window's: going somewhere leaves the place.
    if (isTextField(e.target) || isMeta(e) || e.altKey || e.shiftKey) return false;
    // A menu that is open closes first.
    if (document.querySelector("[role='menu']:not([hidden])")) return false;
    const showing = shown();
    // One of the end's, in the focused view: the stage has its own keys.
    if (showing && !steps) return false;
    const onward = e.key === "ArrowRight" || e.key === "j";
    const backward = e.key === "ArrowLeft" || e.key === "k";
    if (showing) {
      // Escape goes one back at a time: a zoomed picture to Fit, the label to the line, then out.
      const zoomed = morph.current?.image?.hasAttribute("data-held");
      if (e.key === "Escape" && labelled && !zoomed) {
        toggleLabel();
        return true;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        if (!e.repeat) void trash();
        return true;
      }
      // A held key goes one on, not through the whole day.
      return e.repeat && (onward || backward);
    }
    const control = (e.target as Element | null)?.closest?.("button, a[href]");
    if (e.key === "Escape" || (e.key === " " && !control)) {
      leave();
      return true;
    }
    if (backward && !e.repeat) rule?.back();
    return onward || backward;
  };

  return {
    on,
    row,
    whole: on && !young,
    open,
    leave,
    snap: on ? snap : null,
    another,
    openFromEnd,
    steps,
    labelled,
    toggleLabel,
    trash,
    key,
    tiles,
  };
}
