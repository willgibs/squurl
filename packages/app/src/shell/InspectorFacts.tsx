// The facts at the foot of the Inspector's label: what the file is, when it was added and what it
// is called, a line each. In the Trash, also how long it stays and the way back.
import type { Item, ItemID } from "@squurl/api/types";
import type { ReactElement } from "react";
import { factWords } from "./details.ts";
import { addedLine, fileWords, fromLine } from "./factLines.ts";
import { useOnce } from "./InspectorSource.tsx";
import { cleanName, itemName } from "./labels.ts";
import { daysLeft } from "./messages.ts";
import { missingFileRow } from "./partWords.ts";

export function InspectorFacts({
  item,
  fileOnStage,
  onReveal,
  onRestore,
  fileMissing,
}: {
  item: Item;
  /** A file with no preview: the stage names it and has its verbs, so the label does not. */
  fileOnStage: boolean;
  onReveal?: ((id: ItemID) => Promise<void>) | undefined;
  /** Takes the item out of the Trash. */
  onRestore?: (() => Promise<unknown>) | undefined;
  fileMissing?: boolean | undefined;
}): ReactElement {
  const reveal = useOnce(() => onReveal?.(item.id));
  const restore = useOnce(() => onRestore?.());
  const added = addedLine(item.addedAt);
  const from = fromLine(item);
  const left = daysLeft(item.trashedAt, Date.now());
  // Said once: an item with no title goes by its file's name, which then stands as its title.
  const file = fileOnStage ? "" : fileWords(item);
  const named = !cleanName(item.title) && cleanName(itemName(item)) === cleanName(file);
  return (
    <section className="sq-shell-details" aria-label="Details">
      <p>
        {factWords(item).map((fact, i) => (
          <span key={fact}>
            {i > 0 ? " · " : null}
            {fact}
          </span>
        ))}
      </p>
      {added ? <p>{added}</p> : null}
      {from ? <p>{from}</p> : null}
      {file && (fileMissing || !named) ? (
        <p className="sq-inspector-file" title={file}>
          <bdi>{fileMissing ? missingFileRow(file) : file}</bdi>
        </p>
      ) : null}
      {file && onReveal ? (
        <p>
          <button type="button" className="sq-unbutton sq-shell-link sq-reach" {...reveal}>
            Show in Finder
          </button>
        </p>
      ) : null}
      {left && onRestore ? (
        <p>
          In the Trash, {left.toLowerCase()}{" "}
          <button type="button" className="sq-unbutton sq-shell-link sq-reach" {...restore}>
            Restore
          </button>
        </p>
      ) : null}
    </section>
  );
}
