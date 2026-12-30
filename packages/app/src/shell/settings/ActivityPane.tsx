import { MOVE_WHOLE_MAX } from "@squurl/api/limits";
import type { ClientRecord, UndoTarget } from "@squurl/api/types";
import { type ActivityStore, type ChangeCondition, undoRefusal } from "@squurl/data";
import { ActivityPage, type ActivityUndo } from "@squurl/ui";
import { type ReactElement, useRef } from "react";
import { useBrought } from "../../moves/names.ts";
import { ACTIVITY_KEPT } from "../agentDid.ts";
import type { useActivity } from "../agentStores.ts";
import { changeOfLine } from "../changeOfLine.ts";
import { type OnChanged, type PaneProps, type Told, useKeptFocus, why } from "./pane.tsx";

type Activity = ReturnType<typeof useActivity>;

/** What agents did, as the Activity page and the end of the Agents page show it. */
export type Feed = ReturnType<typeof useFeed>;

export function useFeed({
  activity: { store, snap },
  ownId,
  told,
  now,
  timeZone,
  onChanged,
  onTookBack,
  onOpenChange,
}: {
  activity: Activity;
  ownId: string | undefined;
  told: Told;
  now: number | undefined;
  timeZone: string | undefined;
  onChanged: OnChanged | undefined;
  onTookBack: ((move: UndoTarget) => void) | undefined;
  onOpenChange: ((change: ChangeCondition) => void) | undefined;
}) {
  const { brought } = useBrought(ownId);
  // Undos sent and not answered: a second press sends nothing and records nothing.
  const sending = useRef(new Set<string>());
  // The person's own action: the same history.undo the app's Undo sends. Nothing shows as undone
  // until the core confirms; a refusal leaves a notice.
  const undo = (target: ActivityUndo) => {
    const key = `${target.kind}:${target.id}`;
    if (!store || sending.current.has(key)) return;
    sending.current.add(key);
    const move = snap?.sessions
      .find((s) => s.batchId === target.id)
      ?.changes.find((c) => c.whole && !c.undid)?.whole;
    store
      .undo(target as Parameters<ActivityStore["undo"]>[0])
      .finally(() => sending.current.delete(key))
      .then(
        (back) => {
          if (move) onTookBack?.({ kind: "batch", id: move.batchId });
          // A large move cannot be done again, only brought in again.
          if (back && !(move && move.items > MOVE_WHOLE_MAX)) onChanged?.(back);
        },
        (e: unknown) => told.say(`Could not undo. ${undoRefusal(e) ?? why(e)}`.trim()),
      );
  };
  const show = (c: { id: string }, of: { batchId: string }, words: string) => {
    const s = snap?.sessions.find((x) => x.batchId === of.batchId);
    const change = s?.changes.find((x) => x.id === c.id);
    const what = s && change && changeOfLine(change, s, words);
    if (what) onOpenChange?.(what);
  };
  return {
    status: snap?.status ?? "loading",
    sessions: snap?.sessions ?? [],
    undoing: snap?.undoing ?? new Set<string>(),
    onUndo: undo,
    ...(onOpenChange ? { onOpen: show } : {}),
    brought,
    // Try again on the panel that says the history cannot be read.
    onRetry: () => store?.refresh(),
    ...(now === undefined ? {} : { now }),
    timeZone,
    // The number is the contract's (ACTIVITY_KEEP_DAYS), the same sentence as the toolbar popover's.
    kept: `${ACTIVITY_KEPT}.`,
  };
}

export function ActivityPane({
  open,
  heading,
  told,
  activity: { store, snap },
  feed,
  line,
}: PaneProps & {
  activity: Activity;
  feed: Feed;
  /** The line to start at, back from its items. */
  line: string | null;
}): ReactElement {
  useKeptFocus({ open, heading });
  return (
    <ActivityPage
      {...feed}
      start={line}
      headingRef={heading}
      apps={snap?.apps ?? []}
      filter={snap?.filter ?? null}
      onFilter={(id) => store?.setFilter(id as ClientRecord["id"] | null)}
      hasMore={snap?.hasMore ?? false}
      onLoadMore={store ? () => void store.loadMore() : undefined}
      notices={told.notices}
      onDismissNotice={told.dismiss}
    />
  );
}
