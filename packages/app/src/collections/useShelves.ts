import type { CoreClient } from "@squurl/core-client";
import type { LibraryStore } from "@squurl/data";
import { useLayoutEffect, useState } from "react";
import { usePart } from "../lazy.ts";
import { smallPart } from "../shell/parts.ts";
import type { Shelves } from "./shelves.ts";

/**
 * The window's shelves: made again for another library (the samples), null before the first. They
 * come with the part that draws them, which is asked for by who shows the page; made before the
 * frame that shows it, so the page opens on them.
 */
export function useShelves(client: CoreClient, library: LibraryStore | null): Shelves | null {
  const [shelves, setShelves] = useState<Shelves | null>(null);
  const part = usePart(smallPart, false);
  useLayoutEffect(() => {
    if (!library || !part) return;
    const made = new part.Shelves(client, library);
    setShelves(made);
    return () => {
      made.dispose();
      setShelves(null);
    };
  }, [client, library, part]);
  return shelves;
}
