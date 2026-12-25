// Asked before an earlier copy of a library that does not open takes its place.

import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import { type ReactElement, useEffect, useRef } from "react";
import { copyLoss } from "./partWords.ts";
import type { OfferedCopy } from "./States.tsx";

/** The confirmation before a copy replaces the damaged database; its action acts once. */
export function OpenCopyQuestion({
  copy,
  why,
  open,
  onClose,
}: {
  copy: OfferedCopy;
  /** Why there is a question at all, where no page says it: over Settings. It names the library. */
  why?: string | undefined;
  open: boolean;
  onClose(): void;
}): ReactElement {
  const answered = useRef(false);
  useEffect(() => {
    if (open) answered.current = false;
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        nested={why !== undefined}
        className="sq-shell-confirm"
        title={why === undefined ? "Open this copy?" : "Open its copy instead?"}
        description={
          why === undefined ? copyLoss(copy.when) : `${why} ${copyLoss(copy.when, true)}`
        }
        actions={
          <>
            <DialogClose render={<Button variant="neutral">Cancel</Button>} />
            <Button
              variant="ink"
              onClick={() => {
                if (answered.current) return;
                answered.current = true;
                copy.onOpen().catch(() => {
                  answered.current = false;
                  onClose();
                });
              }}
            >
              Open Copy
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
