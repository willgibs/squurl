import type { WatchedFolderID } from "@squurl/api/types";
import { type FoldersSnapshot, FoldersStore } from "@squurl/data";
import { CapturePage, type CapturePhoneView, cleanUntrustedText, useToast } from "@squurl/ui";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { folderLine, LIMIT_TIP, MAX_FOLDERS, phoneLines } from "../capture.ts";
import { type PaneProps, useKeptFocus, usePageStore, Waiting } from "./pane.tsx";

/** Its store reads when the page opens, after each of its own commands and on `inbox.arrived`, never on a timer. */
export function CapturePane({
  client,
  host,
  open,
  heading,
  told,
  now = Date.now(),
  timeZone,
}: PaneProps): ReactElement {
  useKeptFocus({ open, heading });
  const toasts = useToast();
  const { store, snap } = usePageStore(FoldersStore, client);
  // The iPhone's code shown again (Show Code); it folds by itself at each arrival.
  const [code, setCode] = useState(false);
  const arrived = snap?.phone?.lastArrivedAt;
  // biome-ignore lint/correctness/useExhaustiveDependencies: folds when a save arrives.
  useEffect(() => setCode(false), [arrived]);
  // The folder panel is open: a second press opens no second one.
  const choosing = useRef(false);
  const choose = async (then: (path: string) => Promise<void> | undefined) => {
    if (choosing.current) return;
    choosing.current = true;
    try {
      const path = await host.chooseFolder?.().catch(() => null);
      if (path) await then(path)?.catch(told.refused);
    } finally {
      choosing.current = false;
    }
  };
  const stop = (id: string) => {
    const f = snap?.folders.find((x) => x.id === id);
    if (!f || !store) return;
    // Undo acts once: a double click or a held Return sends one restore.
    let undone = false;
    store.remove(f.id).then(() => {
      // The name shortened as the built dialogs shorten one, and isolated (FSI ... PDI) so its
      // letters cannot reorder the sentence (as `deleteForeverTitle`).
      toasts.add({
        title: `Stopped watching “\u2068${cleanUntrustedText(f.name)}\u2069”. What it added stays in your library.`,
        actionProps: {
          children: "Undo",
          onClick: () => {
            if (undone) return;
            undone = true;
            store.restore(f.id).catch(told.refused);
          },
        },
      });
    }, told.refused);
  };
  const revealFolder = host.revealFolder;
  return (
    <>
      <CapturePage
        headingRef={heading}
        status={snap?.status ?? "loading"}
        folders={(snap?.folders ?? []).map((f) => ({
          id: f.id,
          // A folder's own name, up to the Mac's 255: a long one ends in “…” by its width.
          name: cleanUntrustedText(f.name, 255),
          path: f.displayPath,
          line: folderLine(f, now, timeZone),
          state: f.state,
          after: f.after,
        }))}
        limit={(snap?.folders.length ?? 0) >= MAX_FOLDERS ? LIMIT_TIP : undefined}
        phone={phoneView(snap, code, now, timeZone)}
        onAdd={host.chooseFolder ? () => void choose((path) => store?.add(path)) : undefined}
        onLocate={
          host.chooseFolder
            ? (id) => void choose((path) => store?.locate(id as WatchedFolderID, path))
            : undefined
        }
        onShowFolder={revealFolder ? (id) => void revealFolder(id).catch(() => {}) : undefined}
        onAfter={(id, after) => {
          store?.setAfter(id as WatchedFolderID, after).catch(told.refused);
        }}
        onStop={stop}
        onPhoneAdded={() => {
          if (snap?.phone) return setCode(false);
          store?.addPhone().catch(told.refused);
        }}
        onShowCode={() => setCode(true)}
        notices={told.notices}
        onDismissNotice={told.dismiss}
      />
      <Waiting until={!!snap && snap.status !== "loading"} />
    </>
  );
}

/** The iPhone's section from the list: iCloud Drive off, not set up, waiting, or arrived. */
function phoneView(
  snap: FoldersSnapshot | null,
  code: boolean,
  now: number,
  timeZone: string | undefined,
): CapturePhoneView {
  const phone = snap?.phone;
  if (snap?.iCloudDrive === "off") return { state: "off" };
  if (!phone) return { state: "new" };
  if (!phone.lastArrivedAt) return { state: "wait", code };
  return { state: "got", id: phone.id, code, ...phoneLines(phone, now, timeZone) };
}
