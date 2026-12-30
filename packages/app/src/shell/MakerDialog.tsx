// Who made what is chosen, written once for all of it. The names some of them have already are offered
// under the field, so one that is right goes on the others with a press.
import type { Item, ItemID } from "@squurl/api/types";
import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import { type FormEvent, type ReactElement, useEffect, useMemo, useState } from "react";
import { MAKER_MAX, makersOf } from "./maker.ts";
import { plural } from "./messages.ts";

/** More names than these are a crowd: the ones that made the most are there. */
const NAMES = 4;

export function MakerDialog(p: {
  /** What it is for; the dialog is open while there is any. */
  ids: readonly ItemID[];
  records(ids: readonly ItemID[]): Promise<ReadonlyMap<ItemID, Item>>;
  onSave(ids: readonly ItemID[], name: string | null): void;
  onClose(): void;
}): ReactElement {
  const { ids, records } = p;
  const [items, setItems] = useState<Item[] | null>(null);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    setItems(null);
    setText(null);
    if (ids.length === 0) return;
    let current = true;
    records(ids).then(
      (found) => current && setItems([...found.values()]),
      () => current && setItems([]),
    );
    return () => {
      current = false;
    };
  }, [ids, records]);
  const makers = useMemo(() => makersOf(items ?? []), [items]);
  const all = makers.length === 1 ? (makers[0]?.name ?? "") : "";
  const written = text ?? all;
  const next = written.trim();
  const same = next === all;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (same) return;
    p.onSave(ids, next || null);
    p.onClose();
  };
  return (
    <Dialog
      open={ids.length > 0}
      onOpenChange={(open) => {
        if (!open) p.onClose();
      }}
    >
      <DialogContent
        title="Maker"
        description={`The name goes on ${plural(ids.length, "selected item")}.`}
        actions={
          <>
            <DialogClose render={<Button variant="neutral">Cancel</Button>} />
            <Button variant="ink" type="submit" form="sq-maker" disabled={same}>
              Save
            </Button>
          </>
        }
      >
        <form id="sq-maker" onSubmit={submit}>
          <input
            className="sq-shell-input"
            aria-label="Maker"
            placeholder="Who made them"
            value={written}
            maxLength={MAKER_MAX}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(e) => setText(e.target.value)}
          />
          {makers.length > 1 ? (
            <ul className="sq-makers" aria-label="Makers of the selected items">
              {makers.slice(0, NAMES).map(({ name, count }) => (
                <li key={name}>
                  {name ? (
                    <button
                      type="button"
                      className="sq-unbutton sq-maker"
                      onClick={() => setText(name)}
                    >
                      <bdi>{name}</bdi>
                      <span>{count.toLocaleString("en-US")}</span>
                    </button>
                  ) : (
                    <span className="sq-maker" data-none="">
                      No maker <span>{count.toLocaleString("en-US")}</span>
                    </span>
                  )}
                </li>
              ))}
              {makers.length > NAMES ? (
                <li className="sq-maker" data-none="">
                  {`${(makers.length - NAMES).toLocaleString("en-US")} more`}
                </li>
              ) : null}
            </ul>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}
