// The two fields "+ Tag" and "+ Collection" turn into (round 10's matching and keys): typing
// narrows the list under the field, Return takes the highlighted row, Escape gives the row of
// offers back. A tag field stays open for the next tag; a collection chosen closes its own.
import type { Collection, Item, Tag as TagRecord } from "@squurl/api/types";
import { Icon } from "@squurl/ui";
import { Check, Search, Tag as TagGlyph } from "lucide-react";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { CutName } from "../collections/CutName.tsx";
import { displayName, fullName } from "../collections/names.ts";
import { tagName } from "./labels.ts";
import { marked } from "./marked.tsx";
import { type PickOption, usePickList } from "./PickList.tsx";
import { PickListBox } from "./PickListBox.tsx";
import { tagMatches, typedTagTarget } from "./tagPicking.ts";

/** The most tags the list offers at once, as the selection bar's picker. */
const SHOWN = 6;
/** Under the field, whose 28 px the list clears by 6. */
const LIST_TOP = 34;

/** Runs a change, one at a time for each key. */
type Send = (key: string, change: () => Promise<void>) => void;

/** The field itself, and its list in view however short the window is. */
function Field(p: { icon: ReactNode; children: ReactNode; list: ReactNode }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const open = p.list !== null;
  useEffect(() => {
    if (open)
      box.current?.querySelector(".sq-shell-picklist")?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <div className="sq-inspector-adding" ref={box}>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is given as a child. */}
      <label className="sq-inspector-field">
        {p.icon}
        {p.children}
      </label>
      {p.list}
    </div>
  );
}

export function TagField({
  item,
  all,
  onAdd,
  onRemoveLast,
  onManage,
  send,
  onClose,
}: {
  item: Item;
  /** Every tag in the library, with its count. */
  all: readonly TagRecord[];
  /** Tags the item by name (an existing tag's exact stored name, or a new one). */
  onAdd(name: string): Promise<void>;
  /** Backspace in the empty field. */
  onRemoveLast(): void;
  /** "Manage Tags…", last in the list: closes it and opens Settings at Tags. */
  onManage?: (() => void) | undefined;
  send: Send;
  /** `back`: focus goes back to the offer. */
  onClose(back: boolean): void;
}): ReactElement {
  const [text, setText] = useState("");
  const list = usePickList();
  const add = (name: string) => {
    if (!name) return;
    setText("");
    list.setActive(0);
    send(`+${name.toLowerCase()}`, () => onAdd(name));
  };
  const target = typedTagTarget(all, text);
  const same = (t: { name: string }) => t.name.toLowerCase() === target.toLowerCase();
  const on = new Set<string>(item.tags.map((t) => t.id));
  const options: PickOption[] = [];
  if (text.trim()) {
    const others = all.filter((t) => !on.has(t.id));
    for (const t of tagMatches(others, text).slice(0, SHOWN))
      options.push({
        key: t.id,
        label: marked(tagName(t), text),
        name: `${tagName(t)}, ${t.itemCount.toLocaleString("en-US")}`,
        trail: t.itemCount.toLocaleString("en-US"),
        choose: () => add(t.name),
      });
    if (target && !item.tags.some(same) && !all.some(same))
      options.push({
        key: "new",
        label: `New tag “${tagName({ name: target })}”`,
        rule: options.length > 0,
        choose: () => add(target),
      });
    // Round 16 (R16-2): the way to the Tags page, last, under a rule. Focus goes back to the offer
    // first, so Settings returns it there when it closes.
    if (onManage && options.length > 0)
      options.push({
        key: "manage",
        label: "Manage Tags…",
        rule: true,
        choose: () => {
          onClose(true);
          requestAnimationFrame(() => requestAnimationFrame(() => onManage()));
        },
      });
  }
  return (
    <Field
      icon={<Icon icon={TagGlyph} size={14} />}
      list={
        options.length > 0 ? (
          <PickListBox list={list} options={options} label="Tags" top={LIST_TOP} />
        ) : null
      }
    >
      <input
        // biome-ignore lint/a11y/noAutofocus: the offer was pressed to type here.
        autoFocus
        aria-label="Add a Tag"
        placeholder="Add a tag"
        value={text}
        maxLength={100}
        autoComplete="off"
        spellCheck={false}
        {...list.fieldProps(options, true)}
        onChange={(e) => {
          setText(e.target.value);
          list.setActive(0);
        }}
        onBlur={() => onClose(false)}
        onKeyDown={(e) => {
          if (list.onKey(e, options)) return;
          if (e.key === "Enter") {
            e.preventDefault();
            if (!e.repeat) add(target);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            onClose(true);
          } else if (e.key === "Backspace" && text === "" && !e.repeat) onRemoveLast();
        }}
      />
    </Field>
  );
}

export function CollectionField({
  item,
  all,
  onAdd,
  onRemove,
  onNew,
  send,
  onClose,
}: {
  item: Item;
  /** Every collection, in the library's order. */
  all: readonly Collection[];
  onAdd(c: Collection): Promise<void>;
  onRemove(c: Collection): Promise<void>;
  /** Names a new collection for the item (the built dialog). */
  onNew(): void;
  send: Send;
  /** `back`: focus goes back to the offer. */
  onClose(back: boolean): void;
}): ReactElement {
  const [text, setText] = useState("");
  const list = usePickList();
  const typed = text.trim().toLowerCase();
  const options: PickOption[] = all
    .filter((c) => !typed || fullName(c).toLowerCase().includes(typed))
    .map((c) => {
      // The item's own are ticked, and choosing one again takes the item out.
      const ticked = item.collectionIds.includes(c.id);
      return {
        key: c.id,
        lead: <CollectionPicture id={c.id} />,
        label: <CutName name={fullName(c)} typed={text} />,
        name: displayName(c),
        selected: ticked,
        trail: ticked ? <Icon icon={Check} size={14} /> : undefined,
        choose: () => {
          onClose(true);
          send(c.id, () => (ticked ? onRemove(c) : onAdd(c)));
        },
      };
    });
  options.push({
    key: "new",
    label: "New Collection…",
    rule: options.length > 0,
    choose: () => {
      onClose(false);
      onNew();
    },
  });
  return (
    <Field
      icon={<Icon icon={Search} size={14} />}
      list={<PickListBox list={list} options={options} label="Collections" top={LIST_TOP} />}
    >
      <input
        // biome-ignore lint/a11y/noAutofocus: the offer was pressed to search here.
        autoFocus
        aria-label="Find a Collection"
        placeholder="Find a collection"
        value={text}
        autoComplete="off"
        spellCheck={false}
        {...list.fieldProps(options, true)}
        onChange={(e) => {
          setText(e.target.value);
          list.setActive(0);
        }}
        onBlur={() => onClose(false)}
        onKeyDown={(e) => {
          if (list.onKey(e, options)) return;
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose(true);
          }
        }}
      />
    </Field>
  );
}
