// The Inspector's tags, edited in place (round 10): the + turns into a field in the row of tags;
// typing lists matching tags with their counts (those on the item left out), Return takes the
// highlighted one and "New tag “…”" makes one; × (on hover or keyboard focus) removes a tag, and
// Backspace in an empty field removes the last. A tag shows once the core has it. A tag an agent
// added carries the agents' icon before its name (round 12, board 2).
import type { Item, Tag as TagRecord } from "@squurl/api/types";
import { AgentMark, Icon, Tag } from "@squurl/ui";
import { Plus } from "lucide-react";
import { type ReactElement, useLayoutEffect, useRef, useState } from "react";
import { useChipFocus } from "./chipFocus.ts";
import { tagName } from "./labels.ts";
import { marked, PickListBox, type PickOption, usePickList } from "./PickList.tsx";
import { tagMatches, typedTagTarget } from "./tagPicking.ts";

type ItemTag = Item["tags"][number];

export interface InspectorTagsProps {
  itemId: string;
  tags: readonly ItemTag[];
  /** Every tag in the library, with its count. */
  all: readonly TagRecord[];
  /** Tags the item by name (an existing tag's exact stored name, or a new one). */
  onAdd(name: string): Promise<void>;
  onRemove(tag: ItemTag): Promise<void>;
  /** "Manage Tags…", last in the list: closes it and opens Settings at Tags. */
  onManage?: (() => void) | undefined;
}

/** The most tags the list offers at once, as the selection bar's picker. */
const SHOWN = 6;

export function InspectorTags({
  itemId,
  tags,
  all,
  onAdd,
  onRemove,
  onManage,
}: InspectorTagsProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const list = usePickList();
  const row = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const busy = useRef(new Set<string>());
  const [top, setTop] = useState(0);
  const chipFocus = useChipFocus(
    tags.map((t) => t.id),
    row,
    () => (open ? field.current : addButton.current),
  );

  // A new item starts with the field closed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item.
  useLayoutEffect(() => {
    setOpen(false);
    setText("");
  }, [itemId]);

  useLayoutEffect(() => {
    const f = field.current;
    if (open && f) setTop(f.offsetTop + f.offsetHeight + 6);
  });

  const once = (key: string, run: () => Promise<void>) => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    void run()
      .catch(() => {})
      .finally(() => busy.current.delete(key));
  };
  const add = (name: string) => {
    if (!name) return;
    setText("");
    list.setActive(0);
    once(`+${name.toLowerCase()}`, () => onAdd(name));
  };
  // By ×: focus follows to the chip that takes its place. By Backspace (`fromField`): focus stays
  // in the field, where the person is typing.
  const remove = (tag: ItemTag, fromField = false) => {
    if (busy.current.has(`-${tag.id}`)) return;
    if (!fromField) chipFocus.removing(tag.id);
    once(`-${tag.id}`, () =>
      onRemove(tag).catch((e: unknown) => {
        if (!fromField) chipFocus.failed();
        throw e;
      }),
    );
  };

  const on = new Set(tags.map((t) => t.id));
  const typed = text.trim();
  const target = typedTagTarget(all, text);
  const exists =
    tags.some((t) => t.name.toLowerCase() === target.toLowerCase()) ||
    all.some((t) => t.name.toLowerCase() === target.toLowerCase());
  const options: PickOption[] = typed
    ? [
        ...tagMatches(
          all.filter((t) => !on.has(t.id)),
          text,
        )
          .slice(0, SHOWN)
          .map((t) => ({
            key: t.id,
            label: marked(tagName(t), text),
            name: `${tagName(t)}, ${t.itemCount.toLocaleString()}`,
            trail: t.itemCount.toLocaleString(),
            choose: () => add(t.name),
          })),
        ...(target && !exists
          ? [
              {
                key: "new",
                label: `New tag “${tagName({ name: target })}”`,
                choose: () => add(target),
              },
            ]
          : []),
      ]
    : [];
  if (options.length > 1 && options[options.length - 1]?.key === "new") {
    (options[options.length - 1] as PickOption).rule = true;
  }

  const close = (refocusAdd: boolean) => {
    setOpen(false);
    setText("");
    list.setActive(0);
    if (refocusAdd) requestAnimationFrame(() => addButton.current?.focus());
  };
  // Round 16 (R16-2): the way to the Tags page, last, under a rule. Focus goes back to the + first,
  // so Settings returns it there when it closes.
  if (onManage && options.length > 0) {
    options.push({
      key: "manage",
      label: "Manage Tags…",
      rule: true,
      choose: () => {
        close(true);
        requestAnimationFrame(() => onManage());
      },
    });
  }

  return (
    <section className="sq-sheet-section sq-shell-picker-section">
      <h3>Tags</h3>
      <div className="sq-shell-chips" ref={row}>
        {tags.map((t) => (
          <Tag
            key={t.id}
            className="sq-shell-chip"
            onRemove={() => remove(t)}
            removeLabel={`Remove the tag ${tagName(t)}`}
          >
            {t.origin === "agent" ? <AgentMark size={12} /> : null}
            <span className="sq-shell-chip-text">{tagName(t)}</span>
          </Tag>
        ))}
        {open ? (
          <input
            ref={field}
            className="sq-shell-chip-field"
            aria-label="Add a Tag"
            value={text}
            maxLength={100}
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
              if (e.key === "Enter") {
                e.preventDefault();
                if (!e.repeat) add(target);
              } else if (e.key === "Escape") {
                e.stopPropagation();
                close(true);
              } else if (e.key === "Backspace" && text === "" && !e.repeat) {
                const last = tags[tags.length - 1];
                if (last) remove(last, true);
              }
            }}
          />
        ) : (
          <button
            ref={addButton}
            type="button"
            className="sq-unbutton sq-shell-add"
            aria-label="Add a tag"
            onClick={() => {
              setOpen(true);
              requestAnimationFrame(() => field.current?.focus());
            }}
          >
            <Icon icon={Plus} size={14} />
          </button>
        )}
      </div>
      {open && options.length > 0 ? (
        <PickListBox list={list} options={options} label="Tags" top={top} />
      ) : null}
    </section>
  );
}
