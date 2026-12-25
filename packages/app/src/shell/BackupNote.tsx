import type { LibraryInfoResult } from "@squurl/api/types";
import { type ReactNode, useMemo } from "react";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import { BACKUPS_FAIL, backupNoteLines } from "./backupWords.ts";
import { NoteOrToast } from "./NoteOrToast.tsx";
import type { Toasts } from "./useUndoLog.ts";

export interface BackupNoteProps {
  info: LibraryInfoResult;
  /** Set while the rail, where the note has its place, is hidden: it is a toast then. */
  toasts: Toasts | null;
  /** The other notes that stay (an update, a temporary place), which wait until this was read. */
  instead: ReactNode;
  /** Settings, where the Backups row says the same for as long as it is so. */
  onShow(page: "general"): void;
  announce(text: string): void;
}

const SHOW = "Show in Settings";

/**
 * Says that the daily copies of the library have failed for days: at the foot of the rail, or as a
 * toast that stays while the rail is hidden. Once for each time they stop: it goes when one of its
 * buttons is pressed, or when a copy works again.
 */
export function BackupNote({ info, toasts, instead, ...p }: BackupNoteProps): ReactNode {
  const [told, setTold] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.backupsTold, info.id), [info.id]),
  );
  // The same for as long as none works.
  const since = info.backup?.failing?.since;
  const [age, why] = (info.backup && backupNoteLines(info.backup, Date.now())) ?? [];
  const news = since !== undefined && since !== told;
  const onLater = () => since && setTold(since);
  const onAct = () => {
    onLater();
    p.onShow("general");
  };
  if (!news || !age || !why) return toasts ? null : instead;
  return (
    <NoteOrToast
      note={{
        key: since,
        title: BACKUPS_FAIL,
        text: `${age} ${why}`,
        act: SHOW,
        onAct,
        later: "Dismiss",
        onLater,
      }}
      lines={[age, why]}
      toasts={toasts}
      announce={p.announce}
    />
  );
}
