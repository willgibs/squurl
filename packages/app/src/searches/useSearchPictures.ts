import type { CoreClient } from "@squurl/core-client";
import type { LibraryStore, SearchPictures } from "@squurl/data";
import { useEffect, useState } from "react";
import { usePart } from "../lazy.ts";
import { useEvent } from "../shell/hooks.ts";
import { smallPart } from "../shell/parts.ts";
import { readClock, type SearchClockOptions } from "../shell/useSearchConditions.tsx";

/** The pictures the kept searches are known by; null where none is kept, and until they are here. */
export function useSearchPictures(
  client: CoreClient,
  store: LibraryStore | null,
  someKept: boolean,
  clock: SearchClockOptions | undefined,
): SearchPictures | null {
  const [pictures, setPictures] = useState<SearchPictures | null>(null);
  const today = useEvent(() => readClock(clock));
  const part = usePart(smallPart, someKept);
  useEffect(() => {
    if (!store || !part || !someKept) return;
    const made = part.SearchPictures.over(client, store, today);
    setPictures(made);
    return () => {
      made.dispose();
      setPictures(null);
    };
  }, [client, store, part, someKept, today]);
  return pictures;
}
