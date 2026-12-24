// A note's words as a field: the Inspector's Note on any other item, and a note's own page on the
// stage (lane IN1), so a note's words show once. Edited in place, growing with its text, saved on
// leaving the field and on Cmd+Return; Escape puts back the text it opened with. A refused save
// keeps the person's text in the field (the shell says why). The text is only ever a value.
import { type ReactElement, useRef } from "react";
import { useDraft, useGrow } from "./draft.ts";
import { leaveField } from "./focus.ts";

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
  label: string;
  /** Focus as it mounts: the note was asked for. */
  autoFocus?: boolean | undefined;
  onEnter?: (() => void) | undefined;
  /** The field was left; `empty` when it now holds no words, `byKey` by Escape. */
  onLeave?: ((empty: boolean, byKey: boolean) => void) | undefined;
}

export function NoteField(p: NoteFieldProps): ReactElement {
  const { stored, onSave } = p;
  const note = useDraft(stored, p.itemKey, (text) => {
    const next = text.trim() === "" ? null : text;
    return (next ?? "") === stored ? Promise.resolve() : onSave(next);
  });
  const grow = useGrow(note.text);
  const escaped = useRef(false);
  return (
    <textarea
      ref={grow}
      className={p.className}
      aria-label={p.label}
      // biome-ignore lint/a11y/noAutofocus: only a note the person just asked to write.
      autoFocus={p.autoFocus}
      placeholder={p.placeholder}
      rows={1}
      value={note.text}
      maxLength={NOTE_MAX}
      onChange={(e) => note.set(e.target.value)}
      onFocus={() => {
        note.begin();
        p.onEnter?.();
      }}
      onBlur={() => {
        const byKey = escaped.current;
        escaped.current = false;
        void note.commit();
        // Escape put the stored text back, which the field does not show yet.
        p.onLeave?.((byKey ? stored : note.text).trim() === "", byKey);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          leaveField(e.currentTarget);
        } else if (e.key === "Escape") {
          e.stopPropagation();
          note.cancel();
          escaped.current = true;
          leaveField(e.currentTarget);
        }
      }}
    />
  );
}
