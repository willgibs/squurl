// A note's words as a field: the Inspector's Note on any other item, and a note's own page on the
// stage (lane IN1), so a note's words show once. Edited in place, growing with its text, saved on
// leaving the field and on Cmd+Return; Escape puts back the text it opened with. A refused save
// keeps the person's text in the field (the shell says why). The text is only ever a value.
import type { ReactElement } from "react";
import { useDraft, useGrow } from "./draft.ts";

/** The longest note the field takes, in UTF-16 units. */
const NOTE_MAX = 20000;

export interface NoteFieldProps {
  /** The note as stored; "" for none. */
  stored: string;
  /** The record the note belongs to: a new one starts afresh. */
  itemKey: unknown;
  /** Saves the note (null clears it); resolves once the core has it, rejects when refused. */
  onSave(note: string | null): Promise<void>;
  className: string;
  placeholder: string;
  label?: string | undefined;
  labelledBy?: string | undefined;
}

export function NoteField(p: NoteFieldProps): ReactElement {
  const { stored, onSave } = p;
  const note = useDraft(stored, p.itemKey, (text) => {
    const next = text.trim() === "" ? null : text;
    return (next ?? "") === stored ? Promise.resolve() : onSave(next);
  });
  const grow = useGrow(note.text);
  return (
    <textarea
      ref={grow}
      className={p.className}
      aria-label={p.label}
      aria-labelledby={p.labelledBy}
      placeholder={p.placeholder}
      rows={1}
      value={note.text}
      maxLength={NOTE_MAX}
      onChange={(e) => note.set(e.target.value)}
      onFocus={note.begin}
      onBlur={() => void note.commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          note.cancel();
          e.currentTarget.blur();
        }
      }}
    />
  );
}
