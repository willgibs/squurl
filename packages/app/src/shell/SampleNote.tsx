// While the sample library is open at run time, the rail's quiet marker grows
// into a note in the reading note's form, with Leave (no confirmation: nothing there is kept).
import { Button, once } from "@squurl/ui";
import { type ReactElement, useId } from "react";
import { SAMPLE_TEXT, SAMPLE_TITLE } from "./firstLaunch.ts";

export function SampleNote({ onLeave }: { onLeave(): void }): ReactElement {
  const id = useId();
  return (
    <div className="sq-shell-sample-note" role="note" aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`} className="sq-shell-place-title">
        {SAMPLE_TITLE}
      </p>
      <p className="sq-shell-place-text">{SAMPLE_TEXT}</p>
      <Button size="sm" onClick={once(onLeave)}>
        Leave
      </Button>
    </div>
  );
}
