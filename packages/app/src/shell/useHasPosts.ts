// Whether the library holds a post. Only an agent or a script can save one, so most never do, and
// then no menu names the kind.
import type { CoreClient } from "@squurl/core-client";
import { useEffect, useState } from "react";

/** Asked once the window shows something (`ready`), and again as the number of items changes. */
export function useHasPosts(
  client: CoreClient,
  items: number | undefined,
  ready: boolean,
): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!ready || items === undefined) return;
    let live = true;
    client.call("items.query", { filter: { kinds: ["post"] }, limit: 1 }).then(
      (r) => live && setHas(r.total > 0),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, items, ready]);
  return has;
}
