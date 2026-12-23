// Asked before an earlier copy of a library that does not open takes its place.

import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import { type ReactElement, useEffect, useRef } from "react";
import { copyLoss } from "./messages.ts";
import type { OfferedCopy } from "./States.tsx";

/** The confirmation before a copy replaces the damaged database; its action acts once. */
export function OpenCopyQuestion({
  copy,
  open,
  onClose,
}: {
  copy: OfferedCopy;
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
        className="sq-shell-confirm"
        title="Open this copy?"
        description={copyLoss(copy.when)}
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
