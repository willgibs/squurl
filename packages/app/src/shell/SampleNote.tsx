// Round 14, R14-2 w7: while the sample library is open at run time, the rail's quiet marker grows
// into a note in the reading note's form, with Leave (no confirmation: nothing there is kept).
import { Button } from "@squurl/ui";
import { type ReactElement, useId } from "react";
import { SAMPLE_TEXT, SAMPLE_TITLE } from "./firstLaunch.ts";
import { useFootFocus } from "./useFootFocus.ts";

export function SampleNote({ onLeave }: { onLeave(): void }): ReactElement {
  const id = useId();
  const { card, focused } = useFootFocus();
  return (
    <div ref={card} className="sq-shell-sample-note" role="note" aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`} className="sq-shell-place-title">
        {SAMPLE_TITLE}
      </p>
      <p className="sq-shell-place-text">{SAMPLE_TEXT}</p>
      <Button
        size="sm"
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={(e) => {
          if (e.relatedTarget) focused.current = false;
        }}
        onClick={(e) => {
          // A double click leaves once: its second click lands on the person's library.
          if (e.detail <= 1) onLeave();
        }}
        onKeyDown={(e) => {
          if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        }}
      >
        Leave
      </Button>
    </div>
  );
}
