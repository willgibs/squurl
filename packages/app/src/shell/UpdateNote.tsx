import { Button } from "@squurl/ui";
import { type ReactElement, useId } from "react";
import type { UpdateNoteView } from "./updates.ts";
import { useFootFocus } from "./useFootFocus.ts";

/**
 * The note at the foot of the rail when an update is ready, or could not be installed (round 18,
 * R18-3 B, w2 and w6), and when backups fail: above Hidden and Trash, under the reading note when
 * both show. It stays until one of its buttons is pressed. Built as the place card is: when it goes
 * while one of its buttons has focus, focus moves to the next control of the foot.
 */
export function UpdateNote({ note }: { note: UpdateNoteView }): ReactElement {
  const id = useId();
  const { card, focused } = useFootFocus();
  const button = (label: string, press: () => void) => (
    <Button
      size="sm"
      aria-describedby={`${id}-title ${id}-text`}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={(e) => {
        if (e.relatedTarget) focused.current = false;
      }}
      onClick={(e) => {
        // A double click acts once: its second click is not another.
        if (e.detail <= 1) press();
      }}
      onKeyDown={(e) => {
        // A held Return acts once: the keys it repeats are not more clicks.
        if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
      }}
    >
      {label}
    </Button>
  );
  return (
    <div ref={card} className="sq-shell-place sq-shell-update">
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
