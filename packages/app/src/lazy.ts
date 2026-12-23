// The interface's parts (shell/parts.ts) and when they are fetched. What a part is, and how a
// component asks for one, is `@squurl/ui`'s lazy.ts: its menus and toasts are a part too.
import { type LazyPart, lazyPart, usePart } from "@squurl/ui";
import { useEffect, useState } from "react";

export { type LazyPart, lazyPart, usePart };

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
