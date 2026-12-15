// The focused view's inspector (recipes §6, round 10 order A): the title (editable, wrapping),
// Link or Source, Tags, Collections, Note, Text in Picture (round 12), Palette, Similar (round 14) and Details. The title
// row stays; the rest scrolls as one. Link and post items show their own address under "Link"
// (round 9, A).
import type { Collection, Item, ItemID, RGB24, Tag as TagRecord } from "@squurl/api/types";
import type { ImageTextStore } from "@squurl/data";
import { Icon, IconButton, Tooltip } from "@squurl/ui";
import { X } from "lucide-react";
import {
  type ComponentProps,
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type RefObject,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  addressParts,
  foundOnPage,
  hostOpensAddresses,
  httpAddress,
  linkAddress,
  openAddress,
  siteOf,
} from "./address.ts";
import { addedWords, fileWords, hasLength, kindWords, lengthWords, sizeWords } from "./details.ts";
import { useDraft, useGrow } from "./draft.ts";
import { InspectorCollections } from "./InspectorCollections.tsx";
import { InspectorPalette } from "./InspectorPalette.tsx";
import { InspectorSimilar, type SimilarSource } from "./InspectorSimilar.tsx";
import { InspectorTags } from "./InspectorTags.tsx";
import { InspectorText } from "./InspectorText.tsx";
import type { InspectorPlace } from "./inspectorPlace.ts";
import { cleanName } from "./labels.ts";
import { missingFileRow } from "./messages.ts";
import { shownPalette } from "./paletteValue.ts";

export interface InspectorEdits {
  addTag(name: string): Promise<void>;
  removeTag(tag: Item["tags"][number]): Promise<void>;
  addToCollection(c: Collection): Promise<void>;
  removeFromCollection(c: Collection): Promise<void>;
  /** Names a new collection for the item. */
  newCollection(): void;
  /** "Manage Tags…" at the foot of the tag list: opens Settings at Tags. */
  manageTags?(): void;
}

export interface InspectorProps {
  item: Item | null;
  collections: readonly Collection[];
  /** Saves a new title; resolves once the core has it, rejects when it was refused. */
  onRename(title: string): Promise<void>;
  /** Saves the note (null clears it); resolves once the core has it, rejects when refused. */
  onNote(note: string | null): Promise<void>;
  /** Every tag in the library, for the tag field's list. */
  tags: readonly TagRecord[];
  /** Tag and collection edits: each resolves once the core has it, rejects when refused. */
  edits: InspectorEdits;
  /** Shows the item's file in Finder; only where the host can (the Mac app). */
  onReveal?: ((id: ItemID) => Promise<void>) | undefined;
  /** The item's file is missing (lane MF1): the File row says so. */
  fileMissing?: boolean | undefined;
  /** The text read in pictures, kept by the data layer (the shell's library). */
  imageTexts?: ImageTextStore | null | undefined;
  onClose(): void;
  /** The "Similar" section's four nearest and "More Like This" (round 14); absent: no section. */
  similar?: SimilarSource | undefined;
  /** For the Inspector button's aria-controls. */
  id?: string | undefined;
  /** Beside the picture (glass, as built), aside (hidden) or over the picture (the overlay
   * surface, never see-through glass), round 15's option B. */
  place?: InspectorPlace | undefined;
  /** The palette swatch's "Show Items of This Color" (round 14): the grid under that Color chip. */
  onShowColor?: ((color: RGB24) => void) | undefined;
}

const host = (url: string): string => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return cleanName(url);
  }
};

/**
 * The longest address a tooltip shows whole, about eleven lines at its width (HttpUrl allows 4096;
 * the end is cut, the start with the site always shows).
 */
const TIP_MAX = 512;

/**
 * A control that sends a command acts once per press: not for the second click of a double
 * click, not for a held Return, and not again while the last one is on its way.
 */
function useOnce(action: () => unknown, when: () => boolean = () => true) {
  const busy = useRef(false);
  return {
    onClick(e: MouseEvent) {
      // Asked at the click, not at render: the shell connects its host after the first render.
      if (!when()) return;
      e.preventDefault();
      if (e.detail > 1 || busy.current) return;
      busy.current = true;
      void Promise.resolve(action()).finally(() => {
        busy.current = false;
      });
    },
    onKeyDown(e: KeyboardEvent) {
      if (e.key === "Enter" && e.repeat && when()) e.preventDefault();
    },
  };
}

/**
 * An address as a link that opens it (through the host where it opens addresses), with `tip` on hover and focus; plain text if not http(s).
 * Left to right, with the site and each segment isolated: no right-to-left letters in the path
 * can reorder the site or move ahead of it.
 */
function AddressLink(p: {
  url: string;
  tip: string;
  parts: string[];
  anchor: ComponentProps<typeof Tooltip>["anchor"];
  /** The whole address (320 px wide, as round 9 draws it), or a page's title or site. */
  wide?: boolean;
}): ReactElement {
  const href = httpAddress(p.url);
  const once = useOnce(() => openAddress(href), hostOpensAddresses);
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
        <span className={p.wide ? "sq-shell-address-tip" : "sq-shell-site-tip"} dir="ltr">
          {p.tip}
        </span>
      }
      anchor={p.anchor}
    >
      <a className="sq-shell-link" dir="ltr" href={href} target="_blank" rel="noreferrer" {...once}>
        {text}
      </a>
    </Tooltip>
  );
}

/**
 * Places a tooltip below a whole section, 14 px under it (round 9): the tooltip's own offset is
 * 8 px, so the anchor reaches 6 px past the section's bottom.
 */
function belowSection(section: RefObject<HTMLElement | null>) {
  return {
    getBoundingClientRect: () => {
      const r = section.current?.getBoundingClientRect() ?? new DOMRect();
      return new DOMRect(r.x, r.y, r.width, r.height + 6);
    },
  };
}

/**
 * The note (round 10): "Add a note" when there is none, edited in place, growing with its text.
 * Saved on leaving the field and on Cmd+Return; Escape puts back the text it opened with. A
 * refused save keeps the person's text in the field (the shell says why).
 */
function Note({
  item,
  onSave,
}: {
  item: Item;
  onSave(note: string | null): Promise<void>;
}): ReactElement {
  const stored = item.note ?? "";
  const note = useDraft(stored, item.id, (text) => {
    const next = text.trim() === "" ? null : text;
    return (next ?? "") === stored ? Promise.resolve() : onSave(next);
  });
  const grow = useGrow(note.text);
  return (
    <section className="sq-sheet-section">
      <h3 id="sq-inspector-note">Note</h3>
      <textarea
        ref={grow}
        className="sq-shell-inspector-note"
        aria-labelledby="sq-inspector-note"
        placeholder="Add a note"
        rows={1}
        value={note.text}
        maxLength={20000}
        onChange={(e) => note.set(e.target.value)}
        onFocus={note.begin}
        onBlur={() => void note.commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            note.cancel();
            e.currentTarget.blur();
          }
        }}
      />
    </section>
  );
}

/** Details (round 10): Kind, Size, Length for what plays, Added with its time, File. */
function Details({
  item,
  onReveal,
  fileMissing,
}: {
  item: Item;
  onReveal?: ((id: ItemID) => Promise<void>) | undefined;
  fileMissing?: boolean | undefined;
}): ReactElement {
  const reveal = useOnce(() => onReveal?.(item.id));
  const size = sizeWords(item);
  const name = fileWords(item);
  const file = name && fileMissing ? missingFileRow(name) : name;
  const added = addedWords(item.addedAt);
  const rows: [string, string][] = [
    ["Kind", kindWords(item)],
    ...(size ? [["Size", size] as [string, string]] : []),
    ...(hasLength(item) ? [["Length", lengthWords(item.duration ?? 0)] as [string, string]] : []),
    ...(added ? [["Added", added] as [string, string]] : []),
    ...(file ? [["File", file] as [string, string]] : []),
  ];
  return (
    <section className="sq-sheet-section">
      <h3>Details</h3>
      <dl className="sq-shell-details">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="sq-numeric">
              {v}
              {k === "File" && onReveal ? (
                <>
                  <br />
                  <button type="button" className="sq-shell-link sq-shell-reveal" {...reveal}>
                    Show in Finder
                  </button>
                </>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function Inspector({
  item,
  collections,
  onRename,
  onNote,
  tags,
  edits,
  onReveal,
  fileMissing,
  imageTexts,
  onClose,
  similar,
  id,
  place = "beside",
  onShowColor,
}: InspectorProps): ReactElement {
  const title = useDraft(item?.title ?? "", item?.id, (text) => {
    const next = text.trim();
    return next === (item?.title ?? "") ? Promise.resolve() : onRename(next);
  });
  const growTitle = useGrow(title.text);
  const [scrolled, setScrolled] = useState(false);
  const linkSection = useRef<HTMLElement>(null);
  const below = useMemo(() => belowSection(linkSection), []);
  const link = linkAddress(item);
  const page = foundOnPage(item);
  const palette = item ? shownPalette(item) : null;
  return (
    <aside
      className="sq-glass sq-shell-inspector"
      data-shape="float"
      data-scrolled={scrolled ? "" : undefined}
      data-material={place === "over" ? "overlay" : undefined}
      aria-label="Inspector"
      id={id}
      hidden={place === "aside"}
      // Brought over, focus moves to the panel itself (no field starts editing).
      tabIndex={-1}
    >
      <div className="sq-sheet-header sq-shell-inspector-head">
        {/* DERIVED: the title edits in place, as a field styled like the title. It wraps but
            stays one value: a line break typed or pasted becomes a space, and Return commits. */}
        <textarea
          ref={growTitle}
          className="sq-shell-inspector-title"
          aria-label="Title"
          placeholder="Untitled"
          rows={1}
          value={title.text}
          maxLength={500}
          spellCheck={false}
          onChange={(e) => title.set(e.target.value.replace(/[\r\n]+/g, " "))}
          onFocus={title.begin}
          onBlur={() => void title.commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              title.cancel();
              e.currentTarget.blur();
            }
          }}
        />
        <IconButton
          label="Close"
          size={28}
          tone="on-glass"
          // Brought over by a double click on the Inspector button, the second click can land
          // here: it is not a press of Close.
          onClick={(e) => e.detail <= 1 && onClose()}
        >
          <Icon icon={X} />
        </IconButton>
      </div>
      <div
        className="sq-shell-inspector-body"
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
      >
        {link ? (
          <section className="sq-sheet-section" ref={linkSection}>
            <h3>Link</h3>
            <AddressLink
              url={link}
              tip={cleanName(link, TIP_MAX)}
              parts={addressParts(link)}
              anchor={below}
              wide
            />
            {page ? (
              <p className="sq-shell-inspector-text">
                Found on{" "}
                <AddressLink
                  url={page}
                  tip={cleanName(item?.sourceTitle) || cleanName(page, TIP_MAX)}
                  parts={[siteOf(page)]}
                  anchor={below}
                />
              </p>
            ) : null}
          </section>
        ) : item?.sourceUrl ? (
          <section className="sq-sheet-section">
            <h3>Source</h3>
            {/* Only an http(s) address is a link: anything else is shown as cleaned text. */}
            {httpAddress(item.sourceUrl) ? (
              <a className="sq-shell-link" href={item.sourceUrl} target="_blank" rel="noreferrer">
                {cleanName(item.sourceTitle) || host(item.sourceUrl)}
              </a>
            ) : (
              <p className="sq-shell-inspector-text">
                <bdi>{cleanName(item.sourceTitle) || host(item.sourceUrl)}</bdi>
              </p>
            )}
          </section>
        ) : null}
        {item ? (
          <>
            <InspectorTags
              itemId={item.id}
              tags={item.tags}
              all={tags}
              onAdd={edits.addTag}
              onRemove={edits.removeTag}
              onManage={edits.manageTags}
            />
            <InspectorCollections
              itemId={item.id}
              all={collections}
              ids={item.collectionIds}
              onAdd={edits.addToCollection}
              onRemove={edits.removeFromCollection}
              onNew={edits.newCollection}
            />
          </>
        ) : null}
        {item ? <Note item={item} onSave={onNote} /> : null}
        {item ? <InspectorText item={item} texts={imageTexts} /> : null}
        {item && palette ? (
          <InspectorPalette itemId={item.id} palette={palette} onShowColor={onShowColor} />
        ) : null}
        {item && similar ? <InspectorSimilar item={item} source={similar} /> : null}
        {item ? <Details item={item} onReveal={onReveal} fileMissing={fileMissing} /> : null}
      </div>
    </aside>
  );
}
