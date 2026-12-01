// The Inspector's collections, edited in place (round 10): the + opens the list with "Find a
// collection" on top; the item's collections carry a tick and choosing one again takes the item
// out; "New collection…" names a new one for the item. × (on hover or keyboard focus) removes.
// A change shows once the core has it.
import type { Collection, CollectionID } from "@squurl/api/types";
import { Icon, Tag } from "@squurl/ui";
import { Check, Plus, Search } from "lucide-react";
import { type ReactElement, useLayoutEffect, useRef, useState } from "react";
import { displayName } from "../collections/names.ts";
import { useChipFocus } from "./chipFocus.ts";
import { marked, PickListBox, type PickOption, usePickList } from "./PickList.tsx";

export interface InspectorCollectionsProps {
  itemId: string;
  /** Every collection, in the library's order. */
  all: readonly Collection[];
  /** The collections the item is in. */
  ids: readonly CollectionID[];
  onAdd(c: Collection): Promise<void>;
  onRemove(c: Collection): Promise<void>;
  /** Names a new collection for the item (the built dialog). */
  onNew(): void;
}

export function InspectorCollections({
  itemId,
  all,
  ids,
  onAdd,
  onRemove,
  onNew,
}: InspectorCollectionsProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const list = usePickList();
  const row = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const busy = useRef(new Set<string>());
  const [top, setTop] = useState(0);
  const inThem = all.filter((c) => ids.includes(c.id));
  const chipFocus = useChipFocus(
    inThem.map((c) => c.id),
    row,
    () => addButton.current,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item.
  useLayoutEffect(() => {
    setOpen(false);
    setText("");
  }, [itemId]);

  useLayoutEffect(() => {
    const b = addButton.current;
    if (open && b) setTop(b.offsetTop + b.offsetHeight + 6);
  });

  const once = (key: string, run: () => Promise<void>) => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    void run()
      .catch(() => {})
      .finally(() => busy.current.delete(key));
  };
  const close = (refocusAdd: boolean) => {
    setOpen(false);
    setText("");
    list.setActive(0);
    if (refocusAdd) requestAnimationFrame(() => addButton.current?.focus());
  };
  const remove = (c: Collection) => {
    if (busy.current.has(c.id)) return;
    chipFocus.removing(c.id);
    once(c.id, () =>
      onRemove(c).catch((e: unknown) => {
        chipFocus.failed();
        throw e;
      }),
    );
  };

  const t = text.trim().toLowerCase();
  const options: PickOption[] = [
    ...all
      .filter((c) => !t || displayName(c).toLowerCase().includes(t))
      .map((c) => {
        const ticked = ids.includes(c.id);
        return {
          key: c.id,
          lead: (
            <span
              className="sq-tag-swatch sq-shell-picklist-swatch"
              style={c.color ? { background: c.color } : undefined}
              aria-hidden="true"
            />
          ),
          label: marked(displayName(c), text),
          name: displayName(c),
          selected: ticked,
          trail: ticked ? <Icon icon={Check} size={14} /> : undefined,
          choose: () => {
            close(true);
            if (ticked) once(c.id, () => onRemove(c));
            else once(c.id, () => onAdd(c));
          },
        } satisfies PickOption;
      }),
    {
      key: "new",
      label: "New collection…",
      rule: true,
      choose: () => {
        close(false);
        onNew();
      },
    },
  ];

  return (
    <section className="sq-sheet-section sq-shell-picker-section">
      <h3>Collections</h3>
      <div className="sq-shell-chips" ref={row}>
        {inThem.map((c) => (
          <Tag
            key={c.id}
            className="sq-shell-chip sq-shell-chip-collection"
            {...(c.color ? { swatch: c.color } : {})}
            onRemove={() => remove(c)}
            removeLabel={`Remove from ${displayName(c)}`}
          >
            <span className="sq-shell-chip-text">{displayName(c)}</span>
          </Tag>
        ))}
        <button
          ref={addButton}
          type="button"
          className="sq-unbutton sq-shell-add"
          aria-label="Add to a collection"
          aria-expanded={open}
          // While the list is open, a press here closes it rather than blurring its field first.
          onPointerDown={(e) => open && e.preventDefault()}
          onClick={() => (open ? close(false) : setOpen(true))}
        >
          <Icon icon={Plus} size={14} />
        </button>
      </div>
      {open ? (
        <PickListBox
          list={list}
          options={options}
          label="Collections"
          top={top}
          className="sq-shell-picklist-collections"
          head={
            <>
              <label className="sq-menu-item sq-shell-picklist-find">
                <Icon icon={Search} size={14} />
                <input
                  // biome-ignore lint/a11y/noAutofocus: the list opens to be searched.
                  autoFocus
                  placeholder="Find a collection"
                  aria-label="Find a collection"
                  value={text}
                  autoComplete="off"
                  spellCheck={false}
                  {...list.fieldProps(options, open)}
                  onChange={(e) => {
                    setText(e.target.value);
                    list.setActive(0);
                  }}
                  onBlur={() => close(false)}
                  onKeyDown={(e) => {
                    if (list.onKey(e, options)) return;
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      close(true);
                    }
                  }}
                />
              </label>
              <div className="sq-menu-separator" role="presentation" />
            </>
          }
        />
      ) : null}
    </section>
  );
}
