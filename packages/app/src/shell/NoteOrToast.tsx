import { type ReactNode, useEffect, useEffectEvent } from "react";
import { UpdateNote } from "./UpdateNote.tsx";
import type { UpdateNoteView } from "./updateNote.ts";
import type { Toasts } from "./useUndoLog.ts";

export interface NoteOrToastProps {
  /** What is said, until one of its buttons is pressed. */
  note: UpdateNoteView;
  /** The lines of the toast, where they are more than one. */
  lines?: string[];
  /** Set while the rail, where the note has its place, is hidden: it is a toast then. */
  toasts: Toasts | null;
  announce(text: string): void;
}

/** What was last read out: hiding and showing the rail does not read it out again. */
let announced = "";

/** A note at the foot of the rail, or, while the rail is hidden, a toast that stays. */
export function NoteOrToast({ note, lines, toasts, ...p }: NoteOrToastProps): ReactNode {
  const { key, title, text, act: label } = note;
  const said = lines?.join("\n") ?? text;
  const act = useEffectEvent(note.onAct);
  const later = useEffectEvent(note.onLater);
  const announce = useEffectEvent(p.announce);
  useEffect(() => {
    const read = announced === key;
    announced = key;
    if (!toasts) {
      if (!read) announce(`${title}. ${said.replaceAll("\n", " ")}`);
      return;
    }
    let leaving = false;
    const id = toasts.add({
      title,
      description: said.split("\n"),
      timeout: 0,
      actionProps: { children: label, onClick: () => act() },
      onClose: () => leaving || later(),
    });
    return () => {
      leaving = true;
      toasts.close(id);
    };
  }, [toasts, key, title, said, label]);
  return toasts ? null : <UpdateNote note={note} />;
}
