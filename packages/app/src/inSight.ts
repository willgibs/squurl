// Keep in Sight: a picture that stays over the person's work, in a window of the Mac's own.
import type { ItemID, ItemKind } from "@squurl/api/types";
import { connectedHost, type KeptInSight } from "./host.ts";

/** Pictures and videos that are neither hidden nor in the Trash: one in sight goes as either happens. */
export const canBeInSight = (item: {
  kind: ItemKind;
  hiddenAt?: string | undefined;
  trashedAt?: string | undefined;
}): boolean =>
  (item.kind === "image" || item.kind === "gif" || item.kind === "video") &&
  item.hiddenAt === undefined &&
  item.trashedAt === undefined;

/** Why none was opened; null when they are in sight. */
export function notInSight(answer: KeptInSight): string | null {
  if (!("most" in answer)) return null;
  const { most, already } = answer;
  return already === 0
    ? `Only ${most} items can be in sight at once`
    : `Only ${most} items can be in sight at once, and ${already} ${already === 1 ? "is" : "are"} already`;
}

export const keepsInSight = (): boolean => connectedHost()?.host.keepInSight !== undefined;

/** Keeps these in sight, or says why not. */
export async function keepInSight(ids: readonly ItemID[]): Promise<void> {
  const connected = connectedHost();
  if (!connected?.host.keepInSight || ids.length === 0) return;
  const why = await connected.host
    .keepInSight(ids.slice(0, 500))
    .then(notInSight, () => "Could not keep it in sight");
  if (why) connected.failed(why);
}
