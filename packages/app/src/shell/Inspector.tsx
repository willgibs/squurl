// The focused view's inspector (recipes §6): title (editable), source, tags and collections.
// Link and post items show their own address under "Link" instead of "Source" (round 9, A).
import type { Collection, Item } from "@squurl/api/types";
import { Icon, IconButton, Tag, Tooltip } from "@squurl/ui";
import { X } from "lucide-react";
import {
  type ComponentProps,
  Fragment,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from "react";
import { displayName } from "../collections/names.ts";
import { addressParts, foundOnPage, httpAddress, linkAddress, siteOf } from "./address.ts";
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

/**
 * The longest address a tooltip shows whole, about eleven lines at its width (HttpUrl allows 4096;
 * the end is cut, the start with the site always shows).
 */
const TIP_MAX = 512;

/**
 * An address as a link that opens it, with `tip` on hover and focus; plain text if not http(s).
 * Left to right, with the site and each segment isolated: no right-to-left letters in the path
 * can reorder the site or move ahead of it.
 */
function AddressLink(p: {
  url: string;
  tip: string;
  parts: string[];
  anchor?: ComponentProps<typeof Tooltip>["anchor"];
}): ReactElement {
  const href = httpAddress(p.url);
  const text = p.parts.map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one address, in order.
    <Fragment key={i}>
      {i > 0 ? "/" : null}
      <bdi>{part}</bdi>
    </Fragment>
  ));
  if (!href) return <span dir="ltr">{text}</span>;
  return (
    <Tooltip
      content={
        <span className="sq-shell-address-tip" dir="ltr">
          {p.tip}
        </span>
      }
      {...(p.anchor ? { anchor: p.anchor } : {})}
    >
      <a className="sq-shell-link" dir="ltr" href={href} target="_blank" rel="noreferrer">
        {text}
      </a>
    </Tooltip>
  );
}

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
  const linkSection = useRef<HTMLElement>(null);
  const link = linkAddress(item);
  const page = foundOnPage(item);
  const added = item ? (
    <p className="sq-shell-inspector-text sq-numeric">
      Added {dateFormat.format(new Date(item.addedAt))}
    </p>
  ) : null;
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
      {link ? (
        <section className="sq-sheet-section" ref={linkSection}>
          <h3>Link</h3>
          <AddressLink
            url={link}
            tip={cleanName(link, TIP_MAX)}
            parts={addressParts(link)}
            anchor={linkSection}
          />
          {page ? (
            <p className="sq-shell-inspector-text">
              Found on{" "}
              <AddressLink
                url={page}
                tip={cleanName(item?.sourceTitle) || cleanName(page, TIP_MAX)}
                parts={[siteOf(page)]}
              />
            </p>
          ) : null}
          {added}
        </section>
      ) : (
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
          {added}
        </section>
      )}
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
