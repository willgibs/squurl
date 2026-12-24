// The line in a collection an agent app added to (w9), under the collection's name: what its newest
// session added, Show Only These, and Undo. Whether it stands there is CollectionMark.tsx's.
//
// The Undo is the Agents page feed's own (one `history.undo` per activity counted), on the shell's
// undo log, so Cmd+Z takes it back; nothing shows as undone before the core confirms.
import type { UndoTarget } from "@squurl/api/types";
import { newBatchId } from "@squurl/core-client";
import { type Condition, undoKey } from "@squurl/data";
import { AgentMark, Button } from "@squurl/ui";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { addedAgo, collectionAdded, collectionAddedThese, undoRefused } from "./agentDid.ts";
import { useActivity } from "./agentStores.ts";
import type { CollectionLineView } from "./CollectionMark.tsx";
import { onlyFirstReturn } from "./keys.ts";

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
  const { added, batch } = line;
  // "a minute ago" moves on at most once a minute.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  const words = only ? collectionAddedThese : collectionAdded;

  // The feed's undo, once per click: every activity counted, each by its id, as one batch.
  const history = useActivity(line.client, true).store;
  const [undoing, setUndoing] = useState(false);
  const sending = useRef(false);
  const undo = () => {
    if (!history || sending.current) return;
    sending.current = true;
    setUndoing(true);
    const batchId = newBatchId();
    const each = added.activityIds.map((id) => history.undo({ kind: "activity", id }, batchId));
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
      for (const back of backs.values()) line.onUndone(back);
      if (refused !== null) line.notice(undoRefused(refused));
      else line.gone();
    });
  };

  return (
    <>
      <span className="sq-shell-collection-line">
        <AgentMark />
        <span>{words(added.clientName, added.items, addedAgo(line.now() - added.at))}</span>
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
          undo();
        }}
      >
        {undoing ? "Undoing…" : "Undo"}
      </Button>
    </>
  );
}
