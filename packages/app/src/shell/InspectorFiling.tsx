// How an item is filed, in the Inspector's label: the collections it is in, each with a picture from
// it, and its tags as one row of chips; under them one quiet row that offers what can be added; and
// the note. Pressed, "+ Collection" and "+ Tag" turn that row into a field in the same place, with
// its list under it, and "+ Note" opens the note below it, so nothing above moves. × (on hover or
// keyboard focus) removes a chip. A change shows once the core has it.
import type { Collection, Item, Tag as TagRecord } from "@squurl/api/types";
import { AgentMark, Icon, Tag } from "@squurl/ui";
import { Plus } from "lucide-react";
import { type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { CutName } from "../collections/CutName.tsx";
import { displayName, fullName } from "../collections/names.ts";
import { PointedAsking } from "../pointed/PointedList.tsx";
import type { usePointedOn } from "../pointed/state.ts";
import { onResize } from "../resize.ts";
import { useChipFocus } from "./chipFocus.ts";
import { CollectionField, TagField } from "./InspectorFields.tsx";
import { InspectorNote } from "./InspectorNote.tsx";
import { tagName } from "./labels.ts";

type ItemTag = Item["tags"][number];

export interface InspectorEdits {
  addTag(name: string): Promise<void>;
  removeTag(tag: ItemTag): Promise<void>;
  addToCollection(c: Collection): Promise<void>;
  removeFromCollection(c: Collection): Promise<void>;
  /** Names a new collection for the item. */
  newCollection(): void;
  /** "Manage Tags…" at the foot of the tag list: opens Settings at Tags. */
  manageTags?(): void;
}

/** With more tags than this the row folds to about four lines, and its last chip unfolds it. */
const TAGS_MOST = 12;
const TAGS_FOLDED = 10;

type Adding = "collection" | "tag" | null;

/** Runs one change at a time for each key: a second press while it is on its way does nothing. */
function useBusy() {
  const busy = useRef(new Set<string>());
  return {
    has: (key: string) => busy.current.has(key),
    run(key: string, change: () => Promise<void>) {
      if (busy.current.has(key)) return;
      busy.current.add(key);
      void change()
        .catch(() => {})
        .finally(() => busy.current.delete(key));
    },
  };
}

export function InspectorFiling({
  item,
  collections,
  tags,
  edits,
  onNote,
  title,
  maker,
  pointed,
}: {
  item: Item;
  /** Every collection, in the library's order. */
  collections: readonly Collection[];
  /** Every tag in the library, with its count. */
  tags: readonly TagRecord[];
  edits: InspectorEdits;
  onNote(note: string | null): Promise<void>;
  /** "+ Title", for an item whose title is not shown above; absent, it is not offered. */
  title?: (() => void) | undefined;
  /** "+ Maker", while nobody is named. */
  maker?: (() => void) | undefined;
  /** The details of the picture on the stage; null without one. */
  pointed: ReturnType<typeof usePointedOn>;
}): ReactElement {
  const [adding, setAdding] = useState<Adding>(null);
  const [writing, setWriting] = useState(false);
  const [wrote, setWrote] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const chips = useRef<HTMLUListElement>(null);
  const offers = useRef<HTMLDivElement>(null);
  const busy = useBusy();
  const inThem = collections.filter((c) => item.collectionIds.includes(c.id));
  const folds = item.tags.length > TAGS_MOST;
  const shown = folds && !unfolded ? item.tags.slice(0, TAGS_FOLDED) : item.tags;
  const offer = (name: string) =>
    offers.current?.querySelector<HTMLElement>(`[data-offer="${name}"]`) ?? null;
  const chipFocus = useChipFocus(
    [...inThem.map((c) => c.id), ...shown.map((t) => t.id)],
    chips,
    () => offers.current?.querySelector<HTMLElement>("input, [data-offer='tag']") ?? null,
  );

  // Another item starts with nothing open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item.
  useLayoutEffect(() => {
    setAdding(null);
    setWriting(false);
    setWrote(false);
    setUnfolded(false);
  }, [item.id]);
  // The note the person was writing is the item's now.
  useLayoutEffect(() => {
    if (item.note) setWriting(false);
  }, [item.note]);

  // By ×: focus follows to the chip that takes its place. By Backspace in the tag field: focus
  // stays in the field, where the person is typing.
  const remove = (id: string, change: () => Promise<void>, fromField = false) => {
    if (busy.has(id)) return;
    if (!fromField) chipFocus.removing(id);
    busy.run(id, () =>
      change().catch((e: unknown) => {
        if (!fromField) chipFocus.failed();
        throw e;
      }),
    );
  };
  const close = (back: Adding) => {
    setAdding(null);
    if (back) requestAnimationFrame(() => offer(back)?.focus());
  };
  // Letters wider than a Mac's set the offers in two lines, and what comes in their place has one:
  // the row keeps its room for it, so nothing under it moves.
  const taken = adding !== null || wrote || !!pointed?.hint;
  const [room, setRoom] = useState<number>();
  useLayoutEffect(() => {
    const row = offers.current;
    if (taken || !row) return;
    return onResize([row], () => setRoom(row.offsetHeight));
  }, [taken]);
  const isNote = item.kind === "note";
  const note = !isNote && (item.note || writing);

  return (
    <>
      {inThem.length + item.tags.length > 0 ? (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops a list's role with its bullets.
        <ul className="sq-shell-chips" role="list" aria-label="Collections and tags" ref={chips}>
          {inThem.map((c) => (
            <li key={c.id}>
              <Tag
                className="sq-shell-chip sq-shell-chip-collection"
                onRemove={() => remove(c.id, () => edits.removeFromCollection(c))}
                removeLabel={`Remove from ${displayName(c)}`}
              >
                <CollectionPicture id={c.id} className="sq-inspector-mark" />
                <span className="sq-shell-chip-text">
                  <CutName name={fullName(c)} />
                </span>
              </Tag>
            </li>
          ))}
          {shown.map((t) => (
            <li key={t.id}>
              <Tag
                className="sq-shell-chip"
                onRemove={() => remove(t.id, () => edits.removeTag(t))}
                removeLabel={`Remove the tag ${tagName(t)}`}
              >
                {t.origin === "agent" ? <AgentMark size={12} /> : null}
                <span className="sq-shell-chip-text">{tagName(t)}</span>
              </Tag>
            </li>
          ))}
          {folds ? (
            <li>
              <button
                type="button"
                className="sq-unbutton sq-inspector-fold"
                aria-expanded={unfolded}
                aria-label={unfolded ? "Show Fewer Tags" : `Show All ${item.tags.length} Tags`}
                onClick={(e) => e.detail <= 1 && setUnfolded(!unfolded)}
              >
                {unfolded ? "Fewer" : `${item.tags.length - shown.length} More`}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
      <div
        className="sq-inspector-offers"
        ref={offers}
        data-adding={adding ?? undefined}
        style={taken ? { minHeight: room } : undefined}
      >
        {pointed?.hint ? (
          <PointedAsking pointed={pointed} />
        ) : adding === "tag" ? (
          <TagField
            item={item}
            all={tags}
            onAdd={edits.addTag}
            onRemoveLast={() => {
              const last = item.tags[item.tags.length - 1];
              if (last) remove(last.id, () => edits.removeTag(last), true);
            }}
            onManage={edits.manageTags}
            send={busy.run}
            onClose={(back) => close(back ? "tag" : null)}
          />
        ) : adding === "collection" ? (
          <CollectionField
            item={item}
            all={collections}
            onAdd={edits.addToCollection}
            onRemove={edits.removeFromCollection}
            onNew={edits.newCollection}
            send={busy.run}
            onClose={(back) => close(back ? "collection" : null)}
          />
        ) : (
          <>
            {title ? (
              <Offer name="title" label="Add a Title" onClick={title}>
                Title
              </Offer>
            ) : null}
            <Offer
              name="collection"
              label="Add to a Collection"
              onClick={() => setAdding("collection")}
            >
              Collection
            </Offer>
            <Offer
              name="tag"
              label="Add a Tag"
              onClick={() => {
                // A new tag has to show where it lands.
                setUnfolded(true);
                setAdding("tag");
              }}
            >
              Tag
            </Offer>
            {isNote || note ? null : (
              <Offer
                name="note"
                label="Add a Note"
                onClick={() => {
                  setWriting(true);
                  setWrote(true);
                }}
              >
                Note
              </Offer>
            )}
            {pointed?.can ? (
              <Offer name="detail" label="Add a Detail" onClick={(byKey) => pointed.on.ask(byKey)}>
                Detail
              </Offer>
            ) : null}
            {maker && !isNote ? (
              <Offer name="maker" label="Add a Maker" onClick={maker}>
                Maker
              </Offer>
            ) : null}
          </>
        )}
      </div>
      {note ? (
        <InspectorNote
          item={item}
          fresh={writing}
          onSave={onNote}
          onLeftEmpty={(byKey) => {
            setWriting(false);
            setWrote(false);
            if (byKey) requestAnimationFrame(() => offer("note")?.focus());
          }}
        />
      ) : null}
    </>
  );
}

function Offer(p: {
  name: string;
  label: string;
  /** `byKey`: with no pointer, from the keyboard or by a screen reader. */
  onClick(byKey: boolean): void;
  children: ReactNode;
}): ReactElement {
  return (
    <button
      type="button"
      className="sq-unbutton sq-inspector-offer"
      data-offer={p.name}
      aria-label={p.label}
      onClick={(e) => e.detail <= 1 && p.onClick(e.detail === 0)}
    >
      <Icon icon={Plus} size={14} />
      {p.children}
    </button>
  );
}
