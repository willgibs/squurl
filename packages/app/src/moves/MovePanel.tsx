// The panel that asks before folders come in: what they hold, what becomes of them, what stays out.
// When nothing can come in it says why, and what would do instead.
import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import { type ReactElement, useRef } from "react";
import type { PanelWords } from "./words.ts";

export function MovePanel({
  words,
  open,
  onBringIn,
  onAnother,
  onClose,
  onClosed,
}: {
  words: PanelWords;
  open: boolean;
  onBringIn(): void;
  /** Asks for another folder; absent where there is no picker. */
  onAnother?: (() => void) | undefined;
  onClose(): void;
  onClosed(): void;
}): ReactElement {
  const first = useRef<HTMLButtonElement>(null);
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
              <Button variant="ink" ref={first} onClick={onBringIn}>
                Bring In
              </Button>
            </>
          ) : (
            <>
              {words.another && onAnother ? (
                <Button onClick={onAnother}>Choose Another Folder…</Button>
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
        {words.leftOut ? <p className="sq-move-left-out">{words.leftOut}</p> : null}
        {words.waits ? <p className="sq-shell-confirm-note">{words.waits}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
