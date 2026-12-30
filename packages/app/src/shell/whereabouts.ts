// Where the items are that a line of Activity speaks of, some of which may have gone since.
import type { CoreClient } from "@squurl/core-client";
import { type ChangeCondition, changeFilter } from "@squurl/data";
import type { ViewId } from "./views.ts";

const PLACES = ["library", "trash", "hidden"] as const;
/** How many there are in each; hidden ones in the Trash count there. */
export type Whereabouts = Record<(typeof PLACES)[number], number>;

export async function whereabouts(client: CoreClient, c: ChangeCondition): Promise<Whereabouts> {
  const [library = 0, trash = 0, hidden = 0] = await Promise.all(
    PLACES.map(async (scope) => {
      const filter = { ...changeFilter(c), scope };
      return (await client.call("items.query", { filter, limit: 1 })).total;
    }),
  );
  return { library, trash, hidden };
}

/** The view that shows them: the library, unless all there are lie in the Trash or are hidden. */
export function viewFor({ library, trash, hidden }: Whereabouts): ViewId {
  return library > 0 || trash + hidden === 0 ? "all" : trash > 0 ? "trash" : "hidden";
}

const placeOf = (view: ViewId): keyof Whereabouts =>
  view === "trash" || view === "hidden" ? view : "library";

/** What the page of a line says of those it does not show: "1 in the Trash", "2 gone". */
export function elsewhere(at: Whereabouts, view: ViewId, of: number): string[] {
  const here = placeOf(view);
  const gone = Math.max(0, of - at.library - at.trash - at.hidden);
  const said: [number, string][] = [
    [here === "library" ? 0 : at.library, "in the library"],
    [here === "trash" ? 0 : at.trash, "in the Trash"],
    [here === "hidden" ? 0 : at.hidden, "hidden"],
    [gone, "gone"],
  ];
  return said.flatMap(([n, where]) => (n > 0 ? [`${n.toLocaleString("en-US")} ${where}`] : []));
}
