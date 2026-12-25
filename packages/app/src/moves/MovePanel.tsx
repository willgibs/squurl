// The panel that asks before folders come in: what they hold, what becomes of them, what stays out.
// When nothing can come in it says why, and what would do instead. For an Eagle library with stars it
// has one thing to choose: whether they are kept as tags.
import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import { type ReactElement, useRef, useState } from "react";
import type { PanelWords } from "./words.ts";

export function MovePanel({
  words,
  open,
  onBringIn,
  onAnother,
  onUpdate,
  onClose,
  onClosed,
}: {
  words: PanelWords;
  open: boolean;
  onBringIn(answer: { starsAsTags: boolean }): void;
  /** Asks for another folder; absent where there is no picker. */
  onAnother?: (() => void) | undefined;
  /** Looks for a newer Squurl; absent where this copy does not check for updates. */
  onUpdate?: (() => void) | undefined;
  onClose(): void;
  onClosed(): void;
}): ReactElement {
  const first = useRef<HTMLButtonElement>(null);
  const [stars, setStars] = useState(false);
  const starsAsTags = words.stars !== undefined && stars;
  const bringIn = () => onBringIn({ starsAsTags });
  return (
    <Dialog
      open={open}
      onOpenChange={(to) => {
        if (!to) onClose();
      }}
      onOpenChangeComplete={(is) => {
        if (!is) onClosed();
      }}
    >
      <DialogContent
        className="sq-shell-confirm sq-move-panel"
        title={words.title}
        description={
          words.lead ? (
            <>
              <span className="sq-move-lead">{words.lead}</span> {words.text}
            </>
          ) : (
            words.text
          )
        }
        initialFocus={first}
        actions={
          words.can ? (
            <>
              <DialogClose render={<Button>Cancel</Button>} />
              <Button variant="ink" ref={first} onClick={bringIn}>
                Bring In
              </Button>
            </>
          ) : (
            <>
              {words.another && onAnother ? (
                <Button onClick={onAnother}>Choose Another Folder…</Button>
              ) : null}
              {words.newer && onUpdate ? (
                <Button onClick={onUpdate}>Check for Updates</Button>
              ) : null}
              <DialogClose
                render={
                  <Button variant="ink" ref={first}>
                    OK
                  </Button>
                }
              />
            </>
          )
        }
      >
        {words.leftOut || words.stays ? (
          <div className="sq-move-left-out">
            {words.leftOut ? <p>{words.leftOut}</p> : null}
            {words.stays ? (
              // Both stand in one place, so that the box moves nothing.
              <p className="sq-move-stays">
                <span data-off={starsAsTags || undefined} aria-hidden={starsAsTags || undefined}>
                  {words.stays.plain}
                </span>
                <span data-off={!starsAsTags || undefined} aria-hidden={!starsAsTags || undefined}>
                  {words.stays.withStars}
                </span>
              </p>
            ) : null}
          </div>
        ) : null}
        {words.stars ? (
          <label className="sq-move-stars">
            <input
              type="checkbox"
              className="sq-move-check"
              checked={stars}
              onChange={(e) => setStars(e.currentTarget.checked)}
              onKeyDown={(e) => {
                // As in the Mac's own panels: Return answers, wherever the focus is.
                if (e.key !== "Enter" || e.repeat) return;
                e.preventDefault();
                bringIn();
              }}
            />
            {words.stars}
          </label>
        ) : null}
        {words.waits ? <p className="sq-shell-confirm-note">{words.waits}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
