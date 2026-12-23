import { Button } from "@squurl/ui";
import { type ReactElement, useId } from "react";
import { PLACE_TEXT, PLACE_TITLE } from "./messages.ts";
import { useFootFocus } from "./useFootFocus.ts";

/**
 * The card at the foot of the rail while the app runs from a temporary place (board R11-4, w4):
 * quiet, never dismissed, the same words for every kind of place. "Show in Finder" shows the app
 * so the person can drag it to Applications; it is absent where the host cannot show it.
 */
export function PlaceNote({ onShow }: { onShow?: (() => void) | undefined }): ReactElement {
  const id = useId();
  const { card, focused } = useFootFocus();
  return (
    <div ref={card} className="sq-shell-place">
      <p id={`${id}-title`} className="sq-shell-place-title">
        {PLACE_TITLE}
      </p>
      <p id={`${id}-text`} className="sq-shell-place-text">
        {PLACE_TEXT}
      </p>
      {onShow ? (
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
            // A double click shows the app once: its second click is not another.
            if (e.detail <= 1) onShow();
          }}
          onKeyDown={(e) => {
            // A held Return shows it once: the keys it repeats are not more clicks.
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
        >
          Show in Finder
        </Button>
      ) : null}
    </div>
  );
}
