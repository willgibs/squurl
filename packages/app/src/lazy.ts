// Parts of the interface kept out of the first chunk. Each is a chunk of its own, fetched in the
// background once the shell's first screen is drawn (`usePreload`), so a person who opens one
// finds it already there and it draws at once; one asked for sooner draws the moment it lands.
import { useEffect, useState } from "react";

export interface LazyPart<T> {
  /** Fetches the part, once: later calls share the fetch. A failed fetch is tried again next call. */
  load(): Promise<T>;
  /** The part once fetched, else null. */
  ready(): T | null;
}

export function lazyPart<T>(fetch: () => Promise<T>): LazyPart<T> {
  let fetching: Promise<T> | null = null;
  let done: T | null = null;
  return {
    load() {
      fetching ??= fetch().then(
        (part) => {
          done = part;
          return part;
        },
        (error: unknown) => {
          fetching = null;
          throw error;
        },
      );
      return fetching;
    },
    ready: () => done,
  };
}

/**
 * The part once fetched, else null. The component that asks fetches it if no one has yet, from its
 * first effect on. One that stands in the window from the start says `when` it wants the part, or
 * it would be fetched before the first screen and hold that up; `usePreload` brings it after.
 */
export function usePart<T>(part: LazyPart<T>, when = true): T | null {
  const [, setHere] = useState(false);
  useEffect(() => {
    if (!when || part.ready() !== null) return;
    let live = true;
    part.load().then(
      () => live && setHere(true),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [part, when]);
  return part.ready();
}

/**
 * Fetches `parts` (a constant list) once the first real screen has been `drawn`: not at the first
 * frame, which only says that the library is loading, and what a person waits for is still to come.
 * True once every fetch has finished, failed ones too (a failed part is fetched again when it is
 * used): the shell counts it in its first loads, which tests and screenshots wait for.
 */
export function usePreload(parts: readonly LazyPart<unknown>[], drawn: boolean): boolean {
  const [done, setDone] = useState(() => parts.every((p) => p.ready() !== null));
  useEffect(() => {
    if (done || !drawn) return;
    let live = true;
    void Promise.allSettled(parts.map((p) => p.load())).then(() => live && setDone(true));
    return () => {
      live = false;
    };
  }, [parts, drawn, done]);
  return done;
}
