import { Button, once } from "@squurl/ui";
import { type ReactElement, useId } from "react";
import { PLACE_TEXT, PLACE_TITLE } from "./partWords.ts";

/**
 * The card at the foot of the rail while the app runs from a temporary place:
 * quiet, never dismissed, the same words for every kind of place. "Show in Finder" shows the app
 * so the person can drag it to Applications; it is absent where the host cannot show it.
 */
export function PlaceNote({ onShow }: { onShow?: (() => void) | undefined }): ReactElement {
  const id = useId();
  return (
    <div className="sq-shell-place">
      <p id={`${id}-title`} className="sq-shell-place-title">
        {PLACE_TITLE}
      </p>
      <p id={`${id}-text`} className="sq-shell-place-text">
        {PLACE_TEXT}
      </p>
      {onShow ? (
        <Button size="sm" aria-describedby={`${id}-title ${id}-text`} onClick={once(onShow)}>
          Show in Finder
        </Button>
      ) : null}
    </div>
  );
}
