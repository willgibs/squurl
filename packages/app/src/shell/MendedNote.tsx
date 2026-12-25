import type { ReactNode } from "react";
import { NoteOrToast } from "./NoteOrToast.tsx";
import type { Toasts } from "./useUndoLog.ts";

export interface MendedNoteProps {
  /** Set while the rail, where the note has its place, is hidden: it is a toast then. */
  toasts: Toasts | null;
  onTold(show: boolean): void;
  announce(text: string): void;
}

/** Says once that part of the library could not be read, and shows where all of it still lies. */
export function MendedNote({ toasts, onTold, announce }: MendedNoteProps): ReactNode {
  return (
    <NoteOrToast
      note={{
        key: "mended",
        title: "Part of your library could not be read",
        text: "Squurl left that part out, and kept the library as it was in its \u201csnapshots\u201d folder.",
        act: "Show in Finder",
        onAct: () => onTold(true),
        later: "Dismiss",
        onLater: () => onTold(false),
      }}
      toasts={toasts}
      announce={announce}
    />
  );
}
