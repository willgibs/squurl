// What the host does with saves' own files: Copy, Quick Look, Show in Finder, Share and Open in
// their app. Each leaves out the saves whose files are missing, says so when that leaves nothing,
// and asks about a file again when the host refused it.
import type { Item, ItemID } from "@squurl/api/types";
import { modalOpen } from "@squurl/ui";
import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { hasFile, type ItemMenuActions } from "../collections/index.ts";
import type { GridHandle } from "../grid/index.ts";
import type { HostServices, OpensIn } from "../host.ts";
import { canBeInSight, keepInSight } from "../inSight.ts";
import { copyPictures } from "./copyPictures.ts";
import { isTextField } from "./keys.ts";
import { AT_ONCE, missingWords, onlyFirst } from "./messages.ts";
import type { FileCheck } from "./useMissingFiles.ts";
import type { GridSelection } from "./useSelection.ts";

const NOT_SHOWN = "Could not show the file in Finder";

export interface FileCommands {
  /** Those of the selection that can be kept in sight. */
  sights(): ItemID[];
  /** The card's menu's rows; each is absent where the host has no command for it. */
  menu: Pick<
    ItemMenuActions,
    "quickLook" | "inSight" | "copy" | "share" | "reveal" | "openFile" | "defaultApp" | "isMissing"
  >;
  /** Shows one save's file in Finder; absent where the host cannot. */
  reveal: ((id: ItemID) => Promise<void>) | undefined;
  /** Cmd+C: copies the selection's files. Absent where the host cannot. */
  copy: (() => void) | undefined;
  /** Opens Quick Look on the selection, or closes it. Absent where the host has none. */
  toggleQuickLook: (() => void) | undefined;
  closeQuickLook(): void;
  /** The selection's saves kept as files that are there, as of the call. */
  selected(): ItemID[];
  /** The one selected save kept as a file, and the name of the app that opens it once known. */
  sole: { id: ItemID; app: OpensIn } | null;
}

export function useFileCommands(o: {
  host: HostServices;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  selection: GridSelection;
  files: FileCheck;
  /** The grid shows with nothing over it: Edit › Copy is the selection's. */
  inGrid: boolean;
  /** Changes with what the grid shows, which closes Quick Look. */
  place: string;
  notice(title: string): void;
}): FileCommands {
  const { host, grid, selection, files, notice, place } = o;
  const { isMissing, refused } = files;
  const { ids: selectedIds, records } = selection;
  const {
    keepInSight: inSight,
    copyPicture,
    share,
    reveal: revealOne,
    revealItems,
    openFile,
    defaultApp,
    quickLook,
    closeQuickLook: hostCloses,
  } = host;

  /** A command takes so many saves at once: says when more were selected. */
  const saidFirst = useCallback(
    (command: string, count: number) => {
      const title = onlyFirst(command, count);
      if (title) notice(title);
    },
    [notice],
  );

  const reveal = useMemo<FileCommands["reveal"]>(
    () =>
      revealOne &&
      (async (id) => {
        if (isMissing(id)) return notice(missingWords(1));
        try {
          await revealOne(id);
        } catch {
          refused([id]);
          notice(NOT_SHOWN);
        }
      }),
    [revealOne, isMissing, refused, notice],
  );

  // ------------------------------------------------------------------- copy

  const copySelection = useCallback(async () => {
    const all = selectedIds();
    const ids = all.slice(0, AT_ONCE);
    const known = await records(ids);
    const kept = ids.filter((id) => hasFile(known.get(id)));
    const there = kept.filter((id) => !isMissing(id));
    if (there.length > 0) {
      // A refusal may mean a file went since it was asked about.
      if (await copyPictures(there)) saidFirst("Copy", all.length);
      else refused(there);
    } else if (kept.length > 0) notice(missingWords(kept.length));
  }, [selectedIds, records, isMissing, saidFirst, refused, notice]);
  // Cmd+C may also cause a copy event, which must not copy a second time.
  const copiedByKey = useRef(0);
  const copy = useMemo(
    () =>
      copyPicture &&
      (() => {
        copiedByKey.current = Date.now();
        void copySelection();
      }),
    [copyPicture, copySelection],
  );
  // Edit › Copy chosen with the pointer: the window's copy event outside a text field.
  const onCopy = useEffectEvent((e: ClipboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (!copyPicture || modalOpen() || !o.inGrid || selection.count === 0) return;
    if (t && (isTextField(t) || t.closest?.("[role='dialog']"))) return;
    if (Date.now() - copiedByKey.current < 500) return;
    if ((document.getSelection()?.toString() ?? "") !== "") return;
    e.preventDefault();
    void copySelection();
  });
  useEffect(() => {
    const listener = (e: ClipboardEvent) => onCopy(e);
    window.addEventListener("copy", listener);
    return () => window.removeEventListener("copy", listener);
  }, []);

  // ------------------------------------------------------------- Quick Look

  const [apps, setApps] = useState<ReadonlyMap<ItemID, OpensIn>>(new Map());
  // The Mac's own panel, over the window: the page only knows that it opened it.
  const looking = useRef(false);
  const closeQuickLook = useCallback(() => {
    if (!looking.current) return;
    looking.current = false;
    hostCloses?.();
  }, [hostCloses]);
  // The selection when it is several, else the focused card.
  const openQuickLook = useCallback(() => {
    const ctl = grid.current?.controller;
    if (!ctl || !quickLook) return;
    const ids = selectedIds();
    const focused = ctl.focusIdx >= 0 ? ctl.rows.idAt(ctl.focusIdx) : null;
    const all = ids.length > 1 ? ids : focused ? [focused] : ids;
    const list = all.filter((id) => !isMissing(id));
    if (list.length === 0) {
      if (all.length > 0) notice(missingWords(all.length));
      return;
    }
    const [only] = list;
    if (list.length === 1 && only && apps.get(only) === false) {
      notice("Quick Look does not show this file");
      return;
    }
    looking.current = true;
    quickLook(list.slice(0, AT_ONCE), Math.max(0, focused ? list.indexOf(focused) : 0));
  }, [grid, quickLook, selectedIds, isMissing, notice, apps]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closed as the grid shows another place.
  useEffect(() => closeQuickLook(), [closeQuickLook, place]);

  // -------------------------------------------------------------- the menu's

  const menu = useMemo<FileCommands["menu"]>(
    () => ({
      ...(quickLook ? { quickLook: openQuickLook } : {}),
      ...(inSight ? { inSight: (ids) => void keepInSight(ids) } : {}),
      ...(copyPicture
        ? {
            copy: (ids) => {
              const count = selectedIds().length;
              void copyPictures(ids).then((ok) => {
                if (ok) saidFirst("Copy", count);
                else refused(ids);
              });
            },
          }
        : {}),
      ...(share
        ? {
            share: (what, at) => {
              saidFirst("Share", selectedIds().length);
              void share(what, at).catch(() => {});
            },
          }
        : {}),
      ...(revealItems || revealOne
        ? {
            reveal: (ids) => {
              const count = selectedIds().length;
              const [one] = ids;
              const shown =
                ids.length === 1 && one && revealOne ? revealOne(one) : revealItems?.(ids);
              void shown?.then(
                () => saidFirst("Show in Finder", count),
                () => {
                  refused(ids);
                  notice(NOT_SHOWN);
                },
              );
            },
          }
        : {}),
      ...(openFile
        ? {
            openFile: (id) =>
              void openFile(id).catch(() => {
                refused([id]);
                notice("Could not open the file");
              }),
          }
        : {}),
      ...(defaultApp ? { defaultApp } : {}),
      isMissing,
    }),
    [
      quickLook,
      openQuickLook,
      inSight,
      copyPicture,
      share,
      revealItems,
      revealOne,
      openFile,
      defaultApp,
      selectedIds,
      saidFirst,
      refused,
      notice,
      isMissing,
    ],
  );

  // ------------------------------------------------------ the selection's file

  const selected = useCallback((): ItemID[] => {
    const loaded = grid.current?.controller.records;
    return selectedIds()
      .slice(0, AT_ONCE)
      .filter((id) => hasFile(loaded?.get(id)) && !isMissing(id));
  }, [grid, selectedIds, isMissing]);
  const sights = useCallback((): ItemID[] => {
    const loaded = grid.current?.controller.records;
    return selected().filter((id) => {
      const item = loaded?.get(id);
      return item !== undefined && canBeInSight(item);
    });
  }, [grid, selected]);
  // The app is asked for once per file: two that are said to be of one kind need not be.
  const { sole } = selection;
  const record = sole ? grid.current?.controller.records?.get(sole) : undefined;
  const soleFile = sole && hasFile(record) && !isMissing(sole) ? sole : null;
  useEffect(() => {
    if (!soleFile || !defaultApp || apps.has(soleFile)) return;
    let live = true;
    defaultApp(soleFile).then(
      (name) => live && setApps((m) => new Map(m).set(soleFile, name)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [soleFile, defaultApp, apps]);

  return {
    menu,
    reveal,
    copy,
    toggleQuickLook: quickLook && (() => (looking.current ? closeQuickLook() : openQuickLook())),
    closeQuickLook,
    selected,
    sights,
    sole: soleFile && { id: soleFile, app: apps.get(soleFile) ?? null },
  };
}
