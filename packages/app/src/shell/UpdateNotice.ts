import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HostServices } from "../host.ts";
import { type UpdateNoteView, updatedToast, updateNote } from "./updateNote.ts";
import { useUpdateState } from "./updates.ts";
import type { Toasts } from "./useUndoLog.ts";

/**
 * What the window says of Squurl's own updates: the note at the rail's foot, which this gives to
 * `onNote`, and one toast after an update. Draws nothing itself (after.ts).
 */
export function UpdateNotice(o: {
  host: HostServices;
  toasts: Toasts;
  announce(text: string): void;
  openWhatsNew(): void;
  onNote(note: UpdateNoteView | null): void;
}): null {
  const { host, toasts, announce, openWhatsNew, onNote } = o;
  const { updates } = host;
  const update = useUpdateState(host);
  // Notes put away with "Later" in this run, by note and version.
  const [later, setLater] = useState<ReadonlySet<string>>(() => new Set());
  const { key, title, text, act } = updateNote(update, later) ?? {};
  const version = update?.available ?? "";
  // The same object while its words are: a new one would draw the rail again.
  const note = useMemo<UpdateNoteView | null>(() => {
    if (!key || !title || !text || !act || !updates) return null;
    const ready = key.startsWith("ready:");
    return {
      key,
      title,
      text,
      act,
      // A refused restart or check says nothing: the note stays, with its button.
      onAct: () => void (ready ? updates.restart() : updates.check()).catch(() => {}),
      onLater: () => {
        setLater((was) => new Set(was).add(key));
        // The ready note is put away for its version; the failed one only for this run.
        if (ready) void updates.dismissNote(version).catch(() => {});
      },
    };
  }, [key, title, text, act, version, updates]);
  useLayoutEffect(() => onNote(note), [note, onNote]);
  // Said once when a note appears, as the reading note is.
  const said = note ? `${note.title}. ${note.text}` : null;
  useEffect(() => {
    if (said) announce(said);
  }, [said, announce]);

  const updated = updatedToast(update);
  const toasted = useRef(false);
  useEffect(() => {
    if (!updated || toasted.current || !updates) return;
    toasted.current = true;
    toasts.add({
      title: updated,
      actionProps: { children: "What’s New", onClick: openWhatsNew },
    });
    void updates.acknowledgeUpdated().catch(() => {});
  }, [updated, updates, toasts, openWhatsNew]);
  return null;
}
