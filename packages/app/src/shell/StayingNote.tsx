import type { LibraryInfoResult } from "@squurl/api/types";
import type { ReactNode } from "react";
import { BackupNote } from "./BackupNote.tsx";
import { MendedNote } from "./MendedNote.tsx";
import { PlaceNote } from "./PlaceNote.tsx";
import { UpdateNote } from "./UpdateNote.tsx";
import type { UpdateNoteView } from "./updateNote.ts";
import type { Toasts } from "./useUndoLog.ts";

export interface StayingNoteProps {
  /** Set while the person was not told that part of the library was left out as it opened. */
  onMendedTold: ((show: boolean) => void) | null;
  /** The library's state while its backups fail, else null. */
  failing: LibraryInfoResult | null;
  /** Set while the rail, where the notes have their place, is not there, beside the page or over
   * it: the ones about the library are toasts then, and the others wait. */
  toasts: Toasts | null;
  /** The app runs from a temporary place: the card that asks to move it (R11-4, w4). */
  place: boolean;
  /** The card's "Show in Finder"; absent where the host cannot show the app. */
  onShowApp: (() => void) | undefined;
  /** The note when an update is ready or was not installed (round 18, R18-3 B). */
  update: UpdateNoteView | null;
  onSettings(page: "general"): void;
  announce(text: string): void;
}

/**
 * The note at the rail's foot that stays until it was read, one at a time: what is wrong with the
 * library comes before the others, which in a small window would leave the list of views no room
 * beside it. None of them is of the first screen, so they come with a part (./parts.ts).
 */
export function StayingNote({ failing, toasts, place, update, ...p }: StayingNoteProps): ReactNode {
  if (p.onMendedTold) {
    return <MendedNote toasts={toasts} onTold={p.onMendedTold} announce={p.announce} />;
  }
  const others = toasts ? null : (
    <>
      {place ? <PlaceNote onShow={p.onShowApp} /> : null}
      {update ? <UpdateNote key={update.key} note={update} /> : null}
    </>
  );
  if (!failing) return others;
  return (
    <BackupNote
      info={failing}
      toasts={toasts}
      instead={others}
      onShow={p.onSettings}
      announce={p.announce}
    />
  );
}
