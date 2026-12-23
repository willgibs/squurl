import type { LibraryInfoResult } from "@squurl/api/types";
import { type ReactNode, useEffect, useEffectEvent, useMemo } from "react";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import { BACKUPS_FAIL, backupNoteLines } from "./backupWords.ts";
import { UpdateNote } from "./UpdateNote.tsx";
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

/** The failure last read out: hiding and showing the rail does not read it out again. */
let announced = "";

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
  const act = useEffectEvent(onAct);
  const later = useEffectEvent(onLater);
  const announce = useEffectEvent(p.announce);
  useEffect(() => {
    if (!news || !age || !why) return;
    const read = announced === since;
    announced = since;
    if (!toasts) {
      if (!read) announce(`${BACKUPS_FAIL}. ${age} ${why}`);
      return;
    }
    let leaving = false;
    const id = toasts.add({
      title: BACKUPS_FAIL,
      description: [age, why],
      timeout: 0,
      actionProps: { children: SHOW, onClick: () => act() },
      onClose: () => leaving || later(),
    });
    return () => {
      leaving = true;
      toasts.close(id);
    };
  }, [news, toasts, since, age, why]);
  if (toasts) return null;
  if (!news) return instead;
  return (
    <UpdateNote
      note={{
        key: since,
        title: BACKUPS_FAIL,
        text: `${age} ${why}`,
        act: SHOW,
        onAct,
        later: "Dismiss",
        onLater,
      }}
    />
  );
}
