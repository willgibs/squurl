import type { Collection, CollectionID, Tag } from "@squurl/api/types";
import {
  Button,
  Divider,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ToolbarActions,
  Tooltip,
} from "@squurl/ui";
import {
  Eye,
  EyeOff,
  FolderMinus,
  FolderPlus,
  RotateCcw,
  Tag as TagIcon,
  Trash2,
  X,
} from "lucide-react";
import { type FormEvent, memo, type ReactElement, useLayoutEffect, useRef, useState } from "react";
import { displayName } from "../collections/names.ts";
import { tagName } from "./labels.ts";

export type BarAction =
  | { kind: "trash" }
  | { kind: "restore" }
  | { kind: "hide" }
  | { kind: "unhide" }
  | { kind: "collection"; id: CollectionID; name: string }
  | { kind: "uncollect"; id: CollectionID; name: string }
  | { kind: "cover"; id: CollectionID; name: string }
  | { kind: "tag"; name: string };

export interface SelectionBarProps {
  count: number;
  /** The view the selection is in decides which actions make sense. */
  place: "library" | "hidden" | "trash";
  collections: readonly Collection[];
  /** The collection the selection is in, when the grid shows one: it can be removed from it. */
  inCollection?: Collection | null;
  tags: readonly Tag[];
  onAction(action: BarAction): void;
  /** Names a new collection for the selection. */
  onNewCollection?(): void;
  onClear(): void;
  /** The bar is closing (it becomes inert) while focus is inside it; move focus elsewhere. */
  onFocusLeaving?(): void;
  /** A modal (the focused view) is open over the bar: it stays as it is but cannot be reached. */
  blocked?: boolean;
}

/**
 * A tag name typed in the tag picker, as sent to the core: trimmed and at most 100 UTF-16 units
 * (the schema's limit), cut between code points so no half of a surrogate pair is sent.
 */
export function typedTagName(text: string): string {
  let out = "";
  for (const ch of text.trim()) {
    if (out.length + ch.length > 100) break;
    out += ch;
  }
  return out.trimEnd();
}

/** The tags whose shown (cleaned) name holds what was typed; the same text the list displays. */
export function tagMatches<T extends { readonly name: string }>(
  tags: readonly T[],
  text: string,
): T[] {
  const t = text.trim().toLowerCase();
  return tags.filter((tag) => !t || tagName(tag).toLowerCase().includes(t));
}

/**
 * The name to send for what was typed. The core finds an existing tag by its name, case-folded; a
 * name that only looks like an existing tag (it holds characters the list never shows) would
 * become a second tag that looks the same, so that tag's stored name is sent instead.
 */
export function typedTagTarget(tags: readonly { readonly name: string }[], text: string): string {
  const name = typedTagName(text);
  const key = name.toLowerCase();
  if (!name || tags.some((tag) => tag.name.toLowerCase() === key)) return name;
  return tags.find((tag) => tagName(tag).toLowerCase() === key)?.name ?? name;
}

function TagPopover({
  tags,
  onTag,
}: {
  tags: readonly Tag[];
  onTag(name: string): void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const matches = tagMatches(tags, text).slice(0, 6);
  const choose = (name: string) => {
    onTag(name);
    setText("");
    setOpen(false);
  };
  // What the person typed is trimmed; a tag picked from the list goes by its exact stored name,
  // so a name with odd spacing an agent chose never becomes a second tag.
  const apply = (typed: string) => {
    const name = typedTagTarget(tags, typed);
    if (name) choose(name);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="quiet" icon={<Icon icon={TagIcon} />}>
            Tag
          </Button>
        }
      />
      <PopoverContent title="Tag" side="top" align="center" className="sq-shell-tag-popover">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            apply(text);
          }}
        >
          {/* DERIVED: a plain text field on the control fill; the handoff draws no input. */}
          <input
            ref={input}
            className="sq-shell-input"
            aria-label="Tag name"
            placeholder="Tag name"
            value={text}
            maxLength={100}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </form>
        {matches.length > 0 ? (
          <div className="sq-shell-tag-list">
            {matches.map((tag) => (
              <button
                key={tag.id}
                type="button"
                className="sq-unbutton sq-shell-tag-option"
                onClick={() => choose(tag.name)}
              >
                {tagName(tag)}
              </button>
            ))}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The floating selection bar (recipes §5): count, Clear, then what can be done to the selection.
 * It rises when the first item is selected and drops when the selection clears. Left out until
 * those features exist: Add to board and Export.
 */
export const SelectionBar = memo(function SelectionBar(p: SelectionBarProps): ReactElement {
  // Keep the last count on screen while the bar drops away.
  const shown = useRef(p.count);
  if (p.count > 0) shown.current = p.count;
  const open = p.count > 0;
  const n = shown.current;
  const root = useRef<HTMLDivElement>(null);
  const { onFocusLeaving } = p;
  // Inert drops focus to the body (Chromium does so as soon as the attribute is set), so whether
  // focus was inside is read while rendering, before the commit makes the bar inert.
  const focusWasInside =
    !open && typeof document !== "undefined" && !!root.current?.contains(document.activeElement);
  useLayoutEffect(() => {
    if (focusWasInside) onFocusLeaving?.();
  }, [focusWasInside, onFocusLeaving]);
  return (
    <div
      ref={root}
      className="sq-shell-selection"
      data-open={open ? "" : undefined}
      inert={!open || p.blocked === true}
    >
      <ToolbarActions label="Selection" className="sq-shell-selection-bar">
        {/* Not a live region: the grid announces the count once it settles. */}
        <span className="sq-shell-selection-count">{n.toLocaleString()} selected</span>
        <Tooltip content="Clear selection" keys={["Esc"]}>
          <IconButton label="Clear selection" size={28} onClick={p.onClear}>
            <Icon icon={X} size={14} />
          </IconButton>
        </Tooltip>
        <Divider />
        {p.place === "trash" ? (
          <Button
            variant="quiet"
            icon={<Icon icon={RotateCcw} />}
            onClick={() => p.onAction({ kind: "restore" })}
          >
            Restore
          </Button>
        ) : (
          <>
            <Menu>
              <MenuTrigger
                render={
                  <Button variant="quiet" icon={<Icon icon={FolderPlus} />}>
                    Add to collection
                  </Button>
                }
              />
              <MenuContent side="top" align="center">
                {p.collections
                  .filter((c) => c.id !== p.inCollection?.id)
                  .map((c) => (
                    <MenuItem
                      key={c.id}
                      onClick={() =>
                        p.onAction({ kind: "collection", id: c.id, name: displayName(c) })
                      }
                    >
                      {displayName(c)}
                    </MenuItem>
                  ))}
                {p.onNewCollection ? (
                  <MenuItem onClick={p.onNewCollection}>New collection…</MenuItem>
                ) : null}
              </MenuContent>
            </Menu>
            {p.inCollection ? (
              <Button
                variant="quiet"
                icon={<Icon icon={FolderMinus} />}
                aria-label={`Remove from ${displayName(p.inCollection)}`}
                onClick={() => {
                  const c = p.inCollection;
                  if (c) p.onAction({ kind: "uncollect", id: c.id, name: displayName(c) });
                }}
              >
                Remove
              </Button>
            ) : null}
            <TagPopover tags={p.tags} onTag={(name) => p.onAction({ kind: "tag", name })} />
            <Divider />
            {p.place === "hidden" ? (
              <Tooltip content="Show in the library">
                <IconButton label="Unhide" onClick={() => p.onAction({ kind: "unhide" })}>
                  <Icon icon={Eye} />
                </IconButton>
              </Tooltip>
            ) : (
              <Tooltip content="Hide">
                <IconButton label="Hide" onClick={() => p.onAction({ kind: "hide" })}>
                  <Icon icon={EyeOff} />
                </IconButton>
              </Tooltip>
            )}
            <Tooltip content="Move to Trash" keys={["⌫"]}>
              <IconButton label="Move to Trash" onClick={() => p.onAction({ kind: "trash" })}>
                <Icon icon={Trash2} />
              </IconButton>
            </Tooltip>
          </>
        )}
      </ToolbarActions>
    </div>
  );
});
