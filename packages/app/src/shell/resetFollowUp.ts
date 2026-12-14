// After Reset paired apps (Settings › Agents) every watched folder and the iPhone's entry has lost
// its client, so nothing they find is saved, though `inbox.folders` still lists them as watching.
// The page stops watching each one, so the Capture page lists only what saves (FX1, Fable's (a),
// 13 December). After 1.0 the core does this itself.
import type { WatchedFolder } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

/**
 * Stops watching every folder and the iPhone's entry, one at a time: a refusal leaves that entry
 * as it is and the others still go. Resolves with the refusals (a list that cannot be read is one).
 */
export async function stopWatchingAll(client: CoreClient): Promise<unknown[]> {
  let folders: readonly WatchedFolder[];
  try {
    ({ folders } = await client.call("inbox.folders", {}));
  } catch (e) {
    return [e];
  }
  const refusals: unknown[] = [];
  for (const f of folders) {
    try {
      await client.call("inbox.removeFolder", { id: f.id });
    } catch (e) {
      refusals.push(e);
    }
  }
  return refusals;
}
