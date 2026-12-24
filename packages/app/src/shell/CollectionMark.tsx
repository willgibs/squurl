// A collection an agent app changed (round 12, board 1, option A, w7 to w9): the dot on its rail
// row (Ember while the app works, neutral until the person opens it) and, inside, one line that
// says what the app's newest session added there, with Undo (CollectionLine.tsx). The facts are the
// events this window receives (CollectionMarks, in memory only); who works is the toolbar's rule
// (AgentWatch).
//
// The line is decided as the collection opens, so nothing in the grid moves by itself while the
// person looks at it; it goes when they leave, and after its Undo.
import type { Collection, CollectionID, UndoTarget } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type AgentWatch,
  type CollectionLine,
  type CollectionMark,
  CollectionMarks,
  type CollectionMarksSnapshot,
  type Condition,
} from "@squurl/data";
import { cleanUntrustedText } from "@squurl/ui";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { fullName } from "../collections/names.ts";
import { collectionChanged } from "./messages.ts";

/** The line in the collection that shows, for its words and its Undo. */
export interface CollectionLineView {
  added: CollectionLine;
  /** What the "From" chip holds; absent when the session's events named no batch. */
  batch?: Extract<Condition, { type: "batch" }>;
  now(): number;
  client: CoreClient;
  onUndone(back: UndoTarget): void;
  notice(text: string): void;
  /** Its Undo is done: the line goes, unless another collection has been opened meanwhile. */
  gone(): void;
}

export interface CollectionMarksView {
  marks: ReadonlyMap<CollectionID, CollectionMark>;
  line: CollectionLineView | null;
}

const NONE: CollectionMarksSnapshot = { marks: new Map() };
const noop = () => () => {};

export function useCollectionMarks(
  client: CoreClient,
  watch: AgentWatch | null,
  options: {
    /** The collection that is the current view, or null. */
    current: CollectionID | null;
    collections: readonly Collection[];
    announce: (text: string) => void;
    /** What takes the undo back: the shell's undo log. */
    onUndone: (back: UndoTarget) => void;
    /** A refusal, said once. */
    notice: (text: string) => void;
  },
): CollectionMarksView {
  const { current, collections, announce, onUndone, notice } = options;
  const [store, setStore] = useState<CollectionMarks | null>(null);
  useEffect(() => {
    if (!watch) return;
    const s = new CollectionMarks(client, watch);
    s.start();
    setStore(s);
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client, watch]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? NONE,
    () => store?.getSnapshot() ?? NONE,
  );
  // Before paint: the row of the collection just opened never shows its dot.
  useLayoutEffect(() => store?.open(current), [store, current]);

  // The line shows only if the collection had one as it opened; Undo takes it away.
  const opened = useRef<{ id: CollectionID | null; shown: boolean }>({ id: null, shown: false });
  if (opened.current.id !== current) {
    opened.current = { id: current, shown: !!(current && store?.lineFor(current)) };
  }
  const line = opened.current.shown && current && store ? store.lineFor(current) : null;

  // Said once, as a collection gains its dot; never for every command.
  const had = useRef<ReadonlySet<CollectionID>>(new Set());
  const names = useRef(collections);
  names.current = collections;
  useEffect(() => {
    const was = had.current;
    had.current = new Set(snap.marks.keys());
    for (const [id, mark] of snap.marks) {
      if (was.has(id)) continue;
      const c = names.current.find((x) => x.id === id);
      if (c) announce(collectionChanged(mark.clientName, cleanUntrustedText(fullName(c))));
      return;
    }
  }, [snap, announce]);

  const [, draw] = useState(0);
  const at = opened.current;
  return {
    marks: snap.marks,
    line: line
      ? {
          added: line,
          ...(line.batchId
            ? {
                batch: {
                  type: "batch" as const,
                  batchId: line.batchId,
                  clientName: line.clientName,
                  items: line.items,
                  at: line.at,
                },
              }
            : {}),
          now: () => watch?.now() ?? Date.now(),
          client,
          onUndone,
          notice,
          gone: () => {
            if (opened.current !== at) return;
            at.shown = false;
            draw((n) => n + 1);
          },
        }
      : null,
  };
}
