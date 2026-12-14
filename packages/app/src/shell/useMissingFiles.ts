// The window's side of a save whose file went missing (lane MF1). One session map for the
// person's own library, made only where a host reaches files (the Mac app; never a browser, and
// never the sample library, whose host has no files). The grid's loaded records feed it, after the
// frame that drew them, so a card never waits for it.
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type Later, MissingFiles } from "@squurl/data";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { GridSource } from "../grid/source.ts";

const afterFrame: Later = (fn) => void requestAnimationFrame(() => setTimeout(fn, 0));
const NONE: ReadonlySet<ItemID> = new Set();
const none = () => () => {};

export function useMissingFiles(client: CoreClient, asks: boolean): MissingFiles | null {
  const [files, setFiles] = useState<MissingFiles | null>(null);
  useEffect(() => {
    if (!asks) {
      setFiles(null);
      return;
    }
    const f = new MissingFiles(client, afterFrame);
    setFiles(f);
    return () => f.dispose();
  }, [client, asks]);
  return files;
}

/** The ids whose files are missing, as a set that changes identity only when they change. */
export function useMissingSet(files: MissingFiles | null): ReadonlySet<ItemID> {
  return useSyncExternalStore(
    files ? files.subscribe : none,
    files ? files.getSnapshot : () => NONE,
  );
}

/** The grid's source, telling `files()` of every page of records it loads. */
export function checkedSource(
  source: GridSource<ItemID, Item>,
  files: () => MissingFiles | null,
): GridSource<ItemID, Item> {
  return {
    page: (cursor, signal) => source.page(cursor, signal),
    records: async (ids, signal) => {
      const got = await source.records(ids, signal);
      files()?.want(got.values());
      return got;
    },
  };
}
