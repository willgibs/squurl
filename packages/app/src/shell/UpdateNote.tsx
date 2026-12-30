import { Button, once } from "@squurl/ui";
import { type ReactElement, useId } from "react";
import type { UpdateNoteView } from "./updateNote.ts";

/**
 * The note at the foot of the rail when an update is ready, or could not be installed,
 * and when backups fail: above Hidden and Trash, under the reading note when
 * both show. It stays until one of its buttons is pressed. Built as the place card is: when it goes
 * while one of its buttons has focus, focus moves to the next control of the foot.
 */
export function UpdateNote({ note }: { note: UpdateNoteView }): ReactElement {
  const id = useId();
  const button = (label: string, press: () => void) => (
    <Button size="sm" aria-describedby={`${id}-title ${id}-text`} onClick={once(press)}>
      {label}
    </Button>
  );
  return (
    <div className="sq-shell-place sq-shell-update">
      <p id={`${id}-title`} className="sq-shell-place-title">
        {note.title}
      </p>
      <p id={`${id}-text`} className="sq-shell-place-text">
        {note.text}
      </p>
      <div className="sq-shell-update-actions">
        {button(note.act, note.onAct)}
        {button(note.later ?? "Later", note.onLater)}
      </div>
    </div>
  );
}
