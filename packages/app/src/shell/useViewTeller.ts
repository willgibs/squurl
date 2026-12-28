import type { BoardEngine } from "@squurl/canvas";
import type { CoreClient } from "@squurl/core-client";
import { useCallback, useEffect, useRef } from "react";
import { useEvent } from "./hooks.ts";
import type { After } from "./parts.ts";
import type { InFront, ViewTeller } from "./viewTeller.ts";

/**
 * Has the core know what is open and selected, once that has rested (viewTeller.ts). `now` is asked
 * then. Returns what to call when a selection changed that draws nothing here.
 */
export function useViewTeller(
  client: CoreClient,
  After: After | null,
  board: BoardEngine | null,
  now: () => InFront,
): () => void {
  const teller = useRef<ViewTeller | null>(null);
  const read = useEvent(now);
  useEffect(() => {
    if (!After) return;
    const made = new After.ViewTeller(client, read);
    teller.current = made;
    return () => {
      teller.current = null;
      made.stop();
    };
  }, [After, client, read]);
  useEffect(() => board?.subscribe(() => teller.current?.touch()), [board]);
  // Whatever is opened is drawn, and the shell with it.
  useEffect(() => teller.current?.touch());
  return useCallback(() => teller.current?.touch(), []);
}
