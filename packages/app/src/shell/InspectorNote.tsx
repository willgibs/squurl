// The note in the Inspector's label: plain text on the ground, edited where it stands. A long one
// stops after ten lines so the rest of the label stays near, and opens whole when it is pressed,
// focused or asked for.

import type { Item } from "@squurl/api/types";
import { once } from "@squurl/ui";
import { type ReactElement, useLayoutEffect, useMemo, useRef, useState } from "react";
import { showAllLabel, wordCount } from "./imageText.ts";
import { NoteField } from "./NoteField.tsx";

/** The lines a long note shows, and how much longer one must be to stop there: never for a line. */
const LINES = 10;
const SPARE = 2;
/** The body type's line (`--sq-type-body`). */
const LINE = 20;

export function InspectorNote({
  item,
  fresh,
  onSave,
  onLeftEmpty,
}: {
  item: Item;
  /** The person asked to write it: it takes focus. */
  fresh: boolean;
  onSave(note: string | null): Promise<void>;
  /** Left with no words in it, by Escape or otherwise. */
  onLeftEmpty(byKey: boolean): void;
}): ReactElement {
  const stored = item.note ?? "";
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again for another note.
  useLayoutEffect(() => {
    const field = box.current?.querySelector("textarea");
    setLong(!!field && field.scrollHeight > (LINES + SPARE) * LINE);
  }, [stored, item.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another item starts folded.
  useLayoutEffect(() => setOpen(false), [item.id]);
  const words = useMemo(() => (long ? wordCount(stored) : 0), [long, stored]);
  const folded = long && !open;
  return (
    <div className="sq-inspector-note">
      <div ref={box} className="sq-inspector-note-box" data-folded={folded || undefined}>
        <NoteField
          stored={stored}
          itemKey={item.id}
          onSave={onSave}
          className="sq-shell-inspector-note"
          placeholder="Add a note"
          label="Note"
          autoFocus={fresh}
          onEnter={() => setOpen(true)}
          onLeave={(empty, byKey) => empty && onLeftEmpty(byKey)}
        />
      </div>
      {long ? (
        <button
          type="button"
          className="sq-unbutton sq-shell-text-action sq-reach"
          aria-expanded={open}
          onClick={once(() => setOpen(!open))}
        >
          {open ? "Show Less" : showAllLabel(words)}
        </button>
      ) : null}
    </div>
  );
}
