import type { ActivityChange, ActivitySession, ChangeCondition } from "@squurl/data";

/** A line of Activity as what a search is limited to; null where it speaks of no items. */
export function changeOfLine(
  c: ActivityChange,
  of: Pick<ActivitySession, "clientKind" | "clientName">,
  words: string,
): ChangeCondition | null {
  if (!c.items || c.read) return null;
  return {
    type: "change",
    row: c.id,
    ...(c.whole ? { batchId: c.whole.batchId } : { activityIds: c.run ?? [c.id] }),
    words,
    clientName: of.clientKind === "app" ? null : of.clientName,
    at: c.at,
    // An item described twice is counted twice in a line of many acts.
    items: c.run ? 0 : c.items,
    undo: !c.undone && !c.undid,
  };
}
