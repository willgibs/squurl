// Naming a new collection for the selected items.

import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import { type FormEvent, type ReactElement, useEffect, useState } from "react";
import { plural } from "../shell/messages.ts";
import { typedName } from "./names.ts";

export interface NewCollectionDialogProps {
  /** How many items will go in; the dialog is open while this is above zero. */
  count: number;
  onCreate(name: string): void;
  onClose(): void;
}

/** Names a new collection for the selected items (the overlay dialog, recipes §14). */
export function NewCollectionDialog({
  count,
  onCreate,
  onClose,
}: NewCollectionDialogProps): ReactElement {
  const [name, setName] = useState("");
  const open = count > 0;
  useEffect(() => {
    if (open) setName("");
  }, [open]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const clean = typedName(name);
    if (!clean) return;
    onCreate(clean);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent
        title="New Collection"
        description={`${plural(count, "selected item")} will go in it.`}
        actions={
          <>
            <DialogClose render={<Button variant="neutral">Cancel</Button>} />
            <Button
              variant="ink"
              type="submit"
              form="sq-new-collection"
              disabled={!typedName(name)}
            >
              Create
            </Button>
          </>
        }
      >
        <form id="sq-new-collection" onSubmit={submit}>
          <input
            className="sq-shell-input"
            aria-label="Collection name"
            placeholder="Collection name"
            value={name}
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
