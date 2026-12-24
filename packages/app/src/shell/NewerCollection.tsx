// A collection saved as one file, given to a Squurl that opens none: whichever way it came in by
// hand, one question over the window says who can open it.
import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import { type ReactElement, useRef } from "react";
import { type NewerFiles, newerWords } from "./newerWords.ts";

export function NewerCollection({
  files,
  onUpdate,
  onClose,
}: {
  files: NewerFiles;
  /** Looks for a newer Squurl; absent where this copy does not check for updates. */
  onUpdate?: (() => void) | undefined;
  onClose(): void;
}): ReactElement {
  const { title, text } = newerWords(files);
  const ok = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="sq-shell-confirm"
        title={title}
        description={text}
        initialFocus={ok}
        actions={
          <>
            {onUpdate ? (
              <Button
                onClick={() => {
                  onClose();
                  onUpdate();
                }}
              >
                Check for Updates
              </Button>
            ) : null}
            <DialogClose
              render={
                <Button variant="ink" ref={ok}>
                  OK
                </Button>
              }
            />
          </>
        }
      />
    </Dialog>
  );
}
