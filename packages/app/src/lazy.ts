// Parts of the interface kept out of the first chunk. Each is a chunk of its own, fetched in the
// background once the shell's first frame is on screen (`usePreload`), so a person who opens one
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

/** The part once fetched, else null; the component that asks fetches it if no one has yet. */
export function usePart<T>(part: LazyPart<T>): T | null {
  const [ready, setReady] = useState<T | null>(part.ready);
  useEffect(() => {
    if (ready !== null) return;
    let live = true;
    part.load().then(
      (p) => live && setReady(() => p),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [part, ready]);
  return ready;
}

/**
 * Fetches `parts` (a constant list) just after the first frame is drawn. True once every fetch
 * has finished, failed ones too (a failed part is fetched again when it is used): the shell counts
 * it in its first loads, which tests and screenshots wait for.
 */
export function usePreload(parts: readonly LazyPart<unknown>[]): boolean {
  const [done, setDone] = useState(() => parts.every((p) => p.ready() !== null));
  useEffect(() => {
    if (done) return;
    let live = true;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        void Promise.allSettled(parts.map((p) => p.load())).then(() => live && setDone(true));
      });
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [parts, done]);
  return done;
}
