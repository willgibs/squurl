import type { Collection, CollectionID, ItemID, Tag } from "@squurl/api/types";
import {
  Button,
  Divider,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  once,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ToolbarActions,
  Tooltip,
} from "@squurl/ui";
import {
  Columns2,
  Eye,
  FolderMinus,
  FolderPlus,
  LayoutDashboard,
  type LucideIcon,
  RotateCcw,
  Tag as TagIcon,
  Trash2,
  X,
} from "lucide-react";
import {
  type FormEvent,
  memo,
  type ReactElement,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type AddToBoardChoices, AddToBoardRows } from "../boards/AddToBoard.tsx";
import { displayName } from "../collections/names.ts";
import { onResize } from "../resize.ts";
import { tagName } from "./labels.ts";
import { tagMatches, typedTagTarget } from "./tagPicking.ts";
import { useBarStands } from "./useBarStands.ts";

export type BarAction =
  | { kind: "trash" }
  | { kind: "restore" }
  | { kind: "hide" }
  | { kind: "unhide" }
  | { kind: "collection"; id: CollectionID; name: string }
  | { kind: "uncollect"; id: CollectionID; name: string }
  | { kind: "cover"; id: CollectionID; name: string }
  /** Takes a link's picture of its page away. */
  | { kind: "removePicture" }
  | { kind: "tag"; name: string };

export interface SelectionBarProps {
  count: number;
  /** The save that is chosen, when it is one. */
  sole: ItemID | null;
  /** The view the selection is in decides which actions make sense. */
  place: "library" | "hidden" | "trash";
  collections: readonly Collection[];
  /** The collection the selection is in, when the grid shows one: it can be removed from it. */
  inCollection?: Collection | null;
  tags: readonly Tag[];
  onAction(action: BarAction): void;
  /** Names a new collection for the selection. */
  onNewCollection?(): void;
  /** Add to Board: a new one, or one of those there are. */
  toBoard?: AddToBoardChoices | undefined;
  /** Looks at them together; absent where they are not two to four pictures. */
  onCompare?: (() => void) | undefined;
  onClear(): void;
  /** In the Trash: asks whether to delete the selection forever (`from` is the bar's button). */
  onDeleteForever?(from: HTMLElement): void;
  /** The bar is closing (it becomes inert) while focus is inside it; move focus elsewhere. */
  onFocusLeaving?(): void;
  /** Something is open over the page (the focused view): the bar cannot be reached. */
  blocked: boolean;
  /** Whether the bar stands: what else is at the window's foot makes room for it. */
  onStands(stands: boolean): void;
}

/** 8 px over the glass, whose edge is 6 px from the buttons in it. */
const OVER_THE_BAR = 14;

function TagPopover({
  tags,
  onTag,
  folded,
}: {
  tags: readonly Tag[];
  onTag(name: string): void;
  folded: boolean;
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
      <Folding folded={folded} label="Tag">
        <PopoverTrigger render={worded(folded, "Tag", TagIcon)} />
      </Folding>
      <PopoverContent
        title="Tag"
        side="top"
        align="center"
        sideOffset={OVER_THE_BAR}
        className="sq-shell-tag-popover"
      >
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

/** A button of the bar with its word, or as its icon with the word as its name. */
const worded = (folded: boolean, label: string, icon: LucideIcon): ReactElement =>
  folded ? (
    <IconButton label={label}>
      <Icon icon={icon} />
    </IconButton>
  ) : (
    <Button variant="quiet" icon={<Icon icon={icon} />}>
      {label}
    </Button>
  );

/** An icon alone says its word in a tooltip. */
const Folding = (p: { folded: boolean; label: string; children: ReactElement }): ReactElement =>
  p.folded ? <Tooltip content={p.label}>{p.children}</Tooltip> : p.children;

function RemoveButton(p: { from: string; folded: boolean; onClick(): void }): ReactElement {
  const label = `Remove from ${p.from}`;
  return p.folded ? (
    <Tooltip content={label}>
      <IconButton label={label} onClick={p.onClick}>
        <Icon icon={FolderMinus} />
      </IconButton>
    </Tooltip>
  ) : (
    <Button
      variant="quiet"
      icon={<Icon icon={FolderMinus} />}
      aria-label={label}
      onClick={p.onClick}
    >
      Remove
    </Button>
  );
}

/** With a tooltip also where its word stands: it says the key. */
const CompareButton = (p: { folded: boolean; onClick(): void }): ReactElement => (
  <Tooltip content="Compare" keys={["C"]}>
    {p.folded ? (
      <IconButton label="Compare" onClick={once(p.onClick)}>
        <Icon icon={Columns2} />
      </IconButton>
    ) : (
      <Button variant="quiet" icon={<Icon icon={Columns2} />} onClick={once(p.onClick)}>
        Compare
      </Button>
    )}
  </Tooltip>
);

/** The order the words go in, from the right. */
const FOLDS = ["compare", "tag", "board", "remove", "collection"] as const;

/**
 * How many of the bar's words fold for it to fit where it stands, tried one after another before
 * the frame is drawn. It starts over when the room or anything the bar says changes (`says`), so
 * one width has one answer.
 */
function useFolds(root: RefObject<HTMLElement | null>, says: string): number {
  const [room, setRoom] = useState(0);
  const key = `${room} ${says}`;
  const [tried, setTried] = useState({ key, folds: 0 });
  if (tried.key !== key) setTried({ key, folds: 0 });
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    return onResize([el], () => setRoom(el.clientWidth));
  }, [root]);
  useLayoutEffect(() => {
    const bar = root.current?.firstElementChild as HTMLElement | null | undefined;
    if (!bar || room === 0 || tried.folds >= FOLDS.length) return;
    if (bar.offsetWidth > room) setTried({ key: tried.key, folds: tried.folds + 1 });
  }, [root, room, tried]);
  return tried.folds;
}

/**
 * The floating selection bar: count, Clear, then what can be done to the selection.
 * It rises when the first item is selected (`useBarStands` says when) and drops when the selection
 * clears. Hide is in the card's menu, the palette and the menu bar.
 */
export const SelectionBar = memo(function SelectionBar(p: SelectionBarProps): ReactElement {
  // Keep the last count on screen while the bar drops away.
  const shown = useRef(p.count);
  if (p.count > 0) shown.current = p.count;
  const open = useBarStands(p.count, p.sole, p.blocked);
  const { onStands } = p;
  useLayoutEffect(() => onStands(open), [open, onStands]);
  // Not when only the page that has it goes (a mode, the library).
  useLayoutEffect(() => () => onStands(false), [onStands]);
  const n = shown.current;
  const root = useRef<HTMLDivElement>(null);
  const { onFocusLeaving } = p;
  const inside = p.inCollection ? displayName(p.inCollection) : null;
  const folds = useFolds(
    root,
    `${n} ${p.place} ${inside !== null} ${p.toBoard !== undefined} ${p.onCompare !== undefined}`,
  );
  const folded = (word: (typeof FOLDS)[number]) => FOLDS.indexOf(word) < folds;
  // Inert drops focus to the body (Chromium does so as soon as the attribute is set), so whether
  // focus was inside is read while rendering, before the commit makes the bar inert.
  const focusWasInside =
    !open && typeof document !== "undefined" && !!root.current?.contains(document.activeElement);
  useLayoutEffect(() => {
    if (focusWasInside) onFocusLeaving?.();
  }, [focusWasInside, onFocusLeaving]);
  // A menu closing after the bar did hands focus back to its trigger, which is inert by now: the
  // grid gets it instead (the same place as when the bar closes first), unless the person has gone on
  // to something else meanwhile: a menu that has just opened would close again.
  const openNow = useRef(open);
  openNow.current = open;
  const menuFinalFocus = (_: unknown, movedOn: boolean) => {
    if (openNow.current) return undefined;
    if (!movedOn) onFocusLeaving?.();
    return false;
  };
  return (
    <div
      ref={root}
      className="sq-shell-selection"
      data-open={open ? "" : undefined}
      inert={!open || p.blocked}
    >
      <ToolbarActions label="Selection" className="sq-shell-selection-bar">
        {/* Not a live region: the grid announces the count once it settles. */}
        <span className="sq-shell-selection-count">{n.toLocaleString("en-US")} selected</span>
        <Tooltip content="Clear Selection" keys={["Esc"]}>
          <IconButton label="Clear Selection" size={28} onClick={p.onClear}>
            <Icon icon={X} size={14} />
          </IconButton>
        </Tooltip>
        <Divider />
        {p.place === "trash" ? (
          <>
            <Button
              variant="quiet"
              icon={<Icon icon={RotateCcw} />}
              onClick={() => p.onAction({ kind: "restore" })}
            >
              Restore
            </Button>
            {/* No Hide, Tag or Add to collection here. */}
            <Button
              variant="quiet"
              icon={<Icon icon={Trash2} />}
              onClick={(e) => p.onDeleteForever?.(e.currentTarget)}
            >
              Delete Forever…
            </Button>
          </>
        ) : (
          <>
            <Menu>
              <Folding folded={folded("collection")} label="Add to Collection">
                <MenuTrigger
                  render={worded(folded("collection"), "Add to Collection", FolderPlus)}
                />
              </Folding>
              <MenuContent
                side="top"
                align="center"
                sideOffset={OVER_THE_BAR}
                finalFocus={menuFinalFocus}
              >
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
                  <MenuItem onClick={p.onNewCollection}>New Collection…</MenuItem>
                ) : null}
              </MenuContent>
            </Menu>
            {p.inCollection && inside !== null ? (
              <RemoveButton
                from={inside}
                folded={folded("remove")}
                onClick={() => {
                  const c = p.inCollection;
                  if (c) p.onAction({ kind: "uncollect", id: c.id, name: displayName(c) });
                }}
              />
            ) : null}
            {p.toBoard ? (
              <Menu>
                <Folding folded={folded("board")} label="Add to Board">
                  <MenuTrigger render={worded(folded("board"), "Add to Board", LayoutDashboard)} />
                </Folding>
                <MenuContent
                  side="top"
                  align="center"
                  sideOffset={OVER_THE_BAR}
                  finalFocus={menuFinalFocus}
                >
                  <AddToBoardRows {...p.toBoard} />
                </MenuContent>
              </Menu>
            ) : null}
            <TagPopover
              tags={p.tags}
              onTag={(name) => p.onAction({ kind: "tag", name })}
              folded={folded("tag")}
            />
            {p.onCompare ? (
              <CompareButton folded={folded("compare")} onClick={p.onCompare} />
            ) : null}
            <Divider />
            {p.place === "hidden" ? (
              <Tooltip content="Unhide">
                <IconButton label="Unhide" onClick={() => p.onAction({ kind: "unhide" })}>
                  <Icon icon={Eye} />
                </IconButton>
              </Tooltip>
            ) : null}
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
