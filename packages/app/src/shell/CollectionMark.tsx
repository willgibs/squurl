// A collection an agent app changed (round 12, board 1, option A, w7 to w9): the dot on its rail
// row (Ember while the app works, neutral until the person opens it) and, inside, one line that
// says what the app's newest session added there, with Undo. The facts are the events this window
// receives (CollectionMarks, in memory only); who works is the toolbar's rule (AgentWatch).
//
// The line is decided as the collection opens, so nothing in the grid moves by itself while the
// person looks at it; it goes when they leave, and after its Undo. That Undo is the Agents page
// feed's own (one `history.undo` per activity counted), on the shell's undo log, so Cmd+Z takes it
// back; nothing shows as undone before the core confirms.
import type { Collection, CollectionID, UndoTarget } from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import {
  type AgentWatch,
  type CollectionMark,
  CollectionMarks,
  type CollectionMarksSnapshot,
  type Condition,
  undoKey,
  undoRefusal,
} from "@squurl/data";
import { AgentMark, Button, cleanUntrustedText } from "@squurl/ui";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { fullName } from "../collections/names.ts";
import { useActivity } from "./agentStores.ts";
import { onlyFirstReturn } from "./keys.ts";
import { addedAgo, collectionAdded, collectionAddedThese, collectionChanged } from "./messages.ts";

/** The line, ready to show. */
export interface CollectionLineView {
  text: string;
  /** The words while the "From" chip shows this session (w11). */
  textThese: string;
  /** What the "From" chip holds; absent when the session's events named no batch. */
  batch?: Extract<Condition, { type: "batch" }>;
  undoing: boolean;
  undo(): void;
}

export interface CollectionMarksView {
  marks: ReadonlyMap<CollectionID, CollectionMark>;
  line: CollectionLineView | null;
}

const NONE: CollectionMarksSnapshot = { marks: new Map() };
const noop = () => () => {};

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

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
    /** The line goes with focus on its Undo: where focus goes instead. */
    onFocusLeaving: () => void;
  },
): CollectionMarksView {
  const { current, collections, announce, onUndone, notice, onFocusLeaving } = options;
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

  // "a minute ago" moves on at most once a minute while the line shows.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!line) return;
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, [line]);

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

  // The feed's undo, once per click: every activity counted, each by its id, as one batch.
  const activity = useActivity(client, line !== null);
  const history = activity.store;
  const [undoing, setUndoing] = useState(false);
  const sending = useRef(false);
  const ids = line?.activityIds;
  const undo = useCallback(() => {
    if (!history || !ids || sending.current) return;
    sending.current = true;
    setUndoing(true);
    const at = opened.current;
    const batchId = newBatchId();
    const each = ids.map((id) => history.undo({ kind: "activity", id }, batchId));
    void Promise.allSettled(each).then((outcomes) => {
      sending.current = false;
      setUndoing(false);
      // One, unless the feed had already sent the undo of one of them by itself.
      const backs = new Map<string, UndoTarget>();
      let refused: unknown = null;
      for (const o of outcomes) {
        if (o.status === "rejected") refused ??= o.reason;
        else if (o.value) backs.set(undoKey(o.value), o.value);
      }
      for (const back of backs.values()) onUndone(back);
      if (refused !== null) {
        const why = undoRefusal(refused) ?? cleanUntrustedText(message(refused), 200);
        notice(`Could not undo. ${why}`.trim());
      } else if (opened.current === at) {
        if (document.activeElement?.closest(".sq-shell-view-line")) onFocusLeaving();
        at.shown = false;
        setTick((n) => n + 1);
      }
    });
  }, [history, ids, onUndone, notice, onFocusLeaving]);

  const now = watch?.now() ?? Date.now();
  return {
    marks: snap.marks,
    line: line
      ? {
          text: collectionAdded(line.clientName, line.items, addedAgo(now - line.at)),
          textThese: collectionAddedThese(line.clientName, line.items, addedAgo(now - line.at)),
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
          undoing,
          undo,
        }
      : null,
  };
}

/** The line's words and Undo (w9), for the view's line under the toolbar. */
export function CollectionLineContent({
  line,
  only,
  onShowOnly,
}: {
  line: CollectionLineView;
  /** The "From" chip shows this session: the words say so and the button is not offered. */
  only: boolean;
  onShowOnly(batch: Extract<Condition, { type: "batch" }>): void;
}): ReactElement {
  const batch = line.batch;
  return (
    <>
      <span className="sq-shell-collection-line">
        <AgentMark />
        <span>{only ? line.textThese : line.text}</span>
      </span>
      {batch && !only ? (
        <Button
          variant="neutral"
          size="sm"
          onKeyDown={onlyFirstReturn}
          onClick={(e) => {
            // One chip per click, also on a double click.
            if (e.detail > 1) return;
            onShowOnly(batch);
          }}
        >
          Show Only These
        </Button>
      ) : null}
      <Button
        variant="neutral"
        size="sm"
        onKeyDown={onlyFirstReturn}
        onClick={(e) => {
          // One undo per click, also on a double click.
          if (e.detail > 1) return;
          line.undo();
        }}
      >
        {line.undoing ? "Undoing…" : "Undo"}
      </Button>
    </>
  );
}
