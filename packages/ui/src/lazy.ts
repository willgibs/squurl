// Code kept out of the first chunk, as parts: each is a chunk of its own, fetched in the background
// once the window's first screen is drawn, so a person who opens one finds it already there and it
// draws at once; one asked for sooner draws the moment it lands.
import { useEffect, useReducer, useSyncExternalStore } from "react";

/** How long after a fetch that failed a part still wanted is asked for again. */
const AGAIN_MS = 1000;

export interface LazyPart<T> {
  /** Fetches the part, once: later calls share the fetch. A failed fetch is tried again next call. */
  load(): Promise<T>;
  /** The part once fetched, else null. */
  ready(): T | null;
  /** The last fetch failed, and none since has come through. */
  failed(): boolean;
  /** Calls `fn` when the part has been fetched, whoever asked for it. */
  subscribe(fn: () => void): () => void;
}

export function lazyPart<T>(fetch: () => Promise<T>): LazyPart<T> {
  let fetching: Promise<T> | null = null;
  let done: T | null = null;
  let failed = false;
  const waiting = new Set<() => void>();
  return {
    load() {
      fetching ??= fetch().then(
        (part) => {
          done = part;
          failed = false;
          for (const fn of [...waiting]) fn();
          return part;
        },
        (error: unknown) => {
          fetching = null;
          failed = true;
          throw error;
        },
      );
      return fetching;
    },
    ready: () => done,
    failed: () => failed,
    subscribe(fn) {
      waiting.add(fn);
      return () => {
        waiting.delete(fn);
      };
    },
  };
}

/**
 * The part once fetched, else null. The component that asks fetches it if no one has yet, from its
 * first effect on. One that stands in the window from the start says `when` it wants the part, or
 * it would be fetched before the first screen and hold that up; `usePreload` (`@squurl/app`) brings
 * it after. A fetch that fails is tried again for as long as the part is wanted; a page says so
 * meanwhile (`PageComing`), and so does a menu (`PopupLate`).
 */
export function usePart<T>(part: LazyPart<T>, when = true): T | null {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  // Read as a store, or a part that comes in just as the component is drawn for a state that did not
  // change is drawn and what hangs on it never runs: React then leaves the effects out, and still
  // remembers their inputs.
  const drawn = useSyncExternalStore(part.subscribe, part.ready, part.ready);
  useEffect(() => (when ? bring(part, drawn !== null, draw) : undefined), [part, when, drawn]);
  return drawn;
}

/** Calls `draw` once the part is here, unless it was `drawn` already. Returns how to stop. */
export function bring(
  part: Pick<LazyPart<unknown>, "load" | "ready">,
  drawn: boolean,
  draw: () => void,
): (() => void) | undefined {
  if (part.ready() !== null) {
    // Somebody else's fetch came in after the component was drawn and before its effects ran.
    if (!drawn) draw();
    return;
  }
  let live = true;
  let again: ReturnType<typeof setTimeout> | undefined;
  const fetch = () =>
    part.load().then(
      () => live && draw(),
      () => {
        if (!live) return;
        draw();
        again = setTimeout(fetch, AGAIN_MS);
      },
    );
  void fetch();
  return () => {
    live = false;
    clearTimeout(again);
  };
}
