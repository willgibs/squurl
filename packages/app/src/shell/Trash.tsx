// The Trash's two questions (board R11-1, A: w4 Delete Forever, w5 Empty Trash). Both end "This
// can't be undone.", hold focus on Cancel, and send their command once, however the action is
// pressed: a double click or a held Return acts once.
import type { ItemID } from "@squurl/api/types";
import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import { type KeyboardEvent, type ReactElement, useEffect, useRef } from "react";
import {
  CANNOT_UNDO,
  DELETE_FOREVER_TEXT,
  deleteForeverTitle,
  emptyTrashText,
} from "./messages.ts";

/** What the person is asked: to delete some items forever, or to empty the Trash. */
export type TrashAsk =
  | { kind: "delete"; ids: readonly ItemID[]; title?: string }
  | { kind: "empty"; count: number; boards: number };

/** A held Return repeats keydown, and every repeat would press the button again. */
export function onlyFirstReturn(e: KeyboardEvent): void {
  if (e.key === "Enter" && e.repeat) e.preventDefault();
}

/**
 * Once the action has gone, a Return still held repeats into whatever takes focus next (a card
 * would open): those repeats are dropped until the key comes up.
 */
function dropHeldReturn(): void {
  const drop = (e: globalThis.KeyboardEvent) => {
    if (e.key !== "Enter" || !e.repeat) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const up = (e: globalThis.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    window.removeEventListener("keydown", drop, true);
    window.removeEventListener("keyup", up, true);
  };
  window.addEventListener("keydown", drop, true);
  window.addEventListener("keyup", up, true);
}

export interface TrashQuestionProps {
  /** The open question; null when none is open. */
  ask: TrashAsk | null;
  onConfirm(ask: TrashAsk): void;
  onClose(): void;
  /**
   * Where focus goes when the question closes (Base UI `finalFocus`): the opener when canceled
   * (WebKit does not focus a button on click, so Base UI cannot know it), else somewhere that
   * stays, since the opener may go with the items. False: the shell has moved focus itself.
   */
  focusAfter(answered: boolean): HTMLElement | false;
}

export function TrashQuestion({
  ask,
  onConfirm,
  onClose,
  focusAfter,
}: TrashQuestionProps): ReactElement {
  // The words stay while the question fades out.
  const last = useRef<TrashAsk | null>(ask);
  if (ask) last.current = ask;
  const shown = ask ?? last.current;
  const answered = useRef(false);
  useEffect(() => {
    if (ask) answered.current = false;
  }, [ask]);
  const confirm = () => {
    if (!ask || answered.current) return;
    answered.current = true;
    onConfirm(ask);
    onClose();
  };
  const del = shown?.kind !== "empty";
  return (
    <Dialog
      open={ask !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="sq-shell-confirm"
        title={
          shown?.kind === "empty"
            ? "Empty the Trash?"
            : deleteForeverTitle(shown?.ids.length ?? 0, shown?.title)
        }
        description={
          shown?.kind === "empty" ? emptyTrashText(shown.count, shown.boards) : DELETE_FOREVER_TEXT
        }
        finalFocus={() => focusAfter(answered.current)}
        actions={
          <>
            <DialogClose
              render={
                <Button variant="neutral" onKeyDown={onlyFirstReturn}>
                  Cancel
                </Button>
              }
            />
            <Button
              variant="ink"
              onKeyDown={(e) => {
                onlyFirstReturn(e);
                if (e.key === "Enter" && !e.repeat) dropHeldReturn();
              }}
              onClick={confirm}
            >
              {del ? "Delete Forever" : "Empty Trash"}
            </Button>
          </>
        }
      >
        <p className="sq-shell-confirm-note">{CANNOT_UNDO}</p>
      </DialogContent>
    </Dialog>
  );
}
