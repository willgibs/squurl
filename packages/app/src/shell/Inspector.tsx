// The focused view's inspector (recipes §6): title (editable), source, tags and collections.
import type { Collection, Item } from "@squurl/api/types";
import { Icon, IconButton, Tag } from "@squurl/ui";
import { X } from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";
import { displayName } from "../collections/names.ts";
import { cleanName, tagName } from "./labels.ts";

export interface InspectorProps {
  item: Item | null;
  collections: readonly Collection[];
  onRename(title: string): void;
  onClose(): void;
}

const host = (url: string): string => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function Inspector({ item, collections, onRename, onClose }: InspectorProps): ReactElement {
  const [title, setTitle] = useState(item?.title ?? "");
  // A new item (J/K) or a change from elsewhere resets the field.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item and its title.
  useEffect(() => setTitle(item?.title ?? ""), [item?.id, item?.title]);
  const commit = () => {
    if (!item) return;
    const next = title.trim();
    if (next !== (item.title ?? "")) onRename(next);
  };
  const inCollections = item ? collections.filter((c) => item.collectionIds.includes(c.id)) : [];
  return (
    <aside className="sq-glass sq-shell-inspector" data-shape="float" aria-label="Inspector">
      <div className="sq-sheet-header">
        {/* DERIVED: the title edits in place, as an input styled like the title. */}
        <input
          className="sq-shell-inspector-title"
          aria-label="Title"
          placeholder="Untitled"
          value={title}
          maxLength={500}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              setTitle(item?.title ?? "");
              e.currentTarget.blur();
            }
          }}
        />
        <IconButton label="Close" size={28} tone="on-glass" onClick={onClose}>
          <Icon icon={X} />
        </IconButton>
      </div>
      <section className="sq-sheet-section">
        <h3>Source</h3>
        {item?.sourceUrl ? (
          <a className="sq-shell-link" href={item.sourceUrl} target="_blank" rel="noreferrer">
            {cleanName(item.sourceTitle) || host(item.sourceUrl)}
          </a>
        ) : (
          <p className="sq-shell-inspector-text">
            {cleanName(item?.fileName) || "Added in Squurl"}
          </p>
        )}
        {item ? (
          <p className="sq-shell-inspector-text sq-numeric">
            Added {dateFormat.format(new Date(item.addedAt))}
          </p>
        ) : null}
      </section>
      <section className="sq-sheet-section">
        <h3>Tags</h3>
        {item && item.tags.length > 0 ? (
          <div className="sq-shell-chips">
            {item.tags.map((t) => (
              <Tag key={t.id}>{tagName(t)}</Tag>
            ))}
          </div>
        ) : (
          <p className="sq-shell-inspector-text">None</p>
        )}
      </section>
      <section className="sq-sheet-section">
        <h3>Collections</h3>
        {inCollections.length > 0 ? (
          <div className="sq-shell-chips">
            {inCollections.map((c) => (
              <Tag key={c.id}>{displayName(c)}</Tag>
            ))}
          </div>
        ) : (
          <p className="sq-shell-inspector-text">None</p>
        )}
      </section>
    </aside>
  );
}
