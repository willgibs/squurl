// The window's side of a save whose file went missing. One session map for the person's own
// library, made only where a host reaches files (the Mac app; never a browser, and never the
// sample library, whose host has no files). The grid's loaded records feed it, after the frame that
// drew them, so a card never waits for it.
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type Later, MissingFiles } from "@squurl/data";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { GridSource } from "../grid/source.ts";

const afterFrame: Later = (fn) => void requestAnimationFrame(() => setTimeout(fn, 0));
const NONE: ReadonlySet<ItemID> = new Set();
const none = () => () => {};

export interface FileCheck {
  /** The saves shown whose files are missing: a set that changes identity only when they change. */
  missing: ReadonlySet<ItemID>;
  /** Whether a command that needs the file must leave this save out, as of the call. */
  isMissing(id: ItemID): boolean;
  /** A host command refused these saves: their files may have gone since they were asked about. */
  refused(ids: readonly ItemID[]): void;
  /** The map for the library that shows, as of the call; null while the samples do. */
  files(): MissingFiles | null;
  /** The map of the person's own library, also while the samples show. */
  own: MissingFiles | null;
}

export function useFileCheck(client: CoreClient, asks: boolean, samplesOpen: boolean): FileCheck {
  const own = useMissingFiles(client, asks);
  const shown = samplesOpen ? null : own;
  const missing = useMissingSet(shown);
  // The grid's source and a command's answer outlive the render that made them.
  const now = useRef(shown);
  now.current = shown;
  const files = useCallback(() => now.current, []);
  const isMissing = useCallback((id: ItemID) => !!now.current?.isMissing(id), []);
  const refused = useCallback((ids: readonly ItemID[]) => void now.current?.recheck(ids), []);
  return useMemo(
    () => ({ missing, isMissing, refused, files, own }),
    [missing, isMissing, refused, files, own],
  );
}

function useMissingFiles(client: CoreClient, asks: boolean): MissingFiles | null {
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

function useMissingSet(files: MissingFiles | null): ReadonlySet<ItemID> {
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
