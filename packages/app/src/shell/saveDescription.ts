// Saves what a picture shows, in the person's own words. It comes with the Inspector, which alone
// asks for it.
import { DESCRIPTION_MAX } from "@squurl/api/limits";
import type { ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { errorText } from "./messages.ts";
import type { Stage } from "./useStage.ts";
import type { Toast } from "./useUndoLog.ts";

/** What a change to the save on the stage is made with, and told through. */
export interface Saving {
  client: CoreClient;
  take: Stage["take"];
  toast: Toast;
}

/** The core kept what was there, and why. */
class RefusedError extends Error {}
const REFUSED: Record<string, string | undefined> = {
  too_long: `it is longer than ${DESCRIPTION_MAX} characters`,
  no_picture: "there is no picture",
};

/** null takes it away. Resolves once the stage has the record as the core now holds it. */
export async function saveDescription(
  { client, take, toast }: Saving,
  id: ItemID,
  words: string | null,
): Promise<void> {
  try {
    const r = await client.call("descriptions.write", { descriptions: [{ id, words }] });
    const [one] = r.outcomes;
    if (one?.status === "refused") throw new RefusedError(REFUSED[one.reason ?? ""]);
    const got = await client.call("items.get", { ids: [id] });
    take(id, got.items[0] ?? null);
    if (r.activityId)
      toast(words === null ? "Removed the description" : "Saved the description", [r.activityId]);
  } catch (e) {
    toast(
      `Could not save the description: ${e instanceof RefusedError ? e.message : errorText(e)}`,
    );
    throw e;
  }
}
