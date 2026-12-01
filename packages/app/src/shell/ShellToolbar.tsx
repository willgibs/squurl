import type { ItemKind, ItemSort } from "@squurl/api/types";
import {
  AgentMark,
  Button,
  Divider,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  ModeSwitcher,
  SearchField,
  Tag,
  Toolbar,
  ToolbarActions,
  Tooltip,
} from "@squurl/ui";
import {
  Check,
  FileIcon,
  ImageIcon,
  ImagePlay,
  LayoutGrid,
  LinkIcon,
  type LucideIcon,
  MessageSquareText,
  NotebookText,
  Plus,
  SquarePlay,
} from "lucide-react";
import { memo, type ReactElement, type Ref } from "react";
import { type CardSize, KINDS, kindsChip, type Mode, ORDER_LABELS, ORDERS } from "./views.ts";

const MODES: { id: Mode; label: string; href: string }[] = [
  { id: "library", label: "Library", href: "#library" },
  { id: "collections", label: "Collections", href: "#collections" },
  { id: "boards", label: "Boards", href: "#boards" },
];

const SIZES: { id: CardSize; label: string }[] = [
  { id: "small", label: "Small" },
  { id: "medium", label: "Medium" },
  { id: "large", label: "Large" },
];

/** DERIVED: Lucide's nearest to the board's drawings; it has no GIF glyph. */
export const KIND_ICONS: Record<ItemKind, LucideIcon> = {
  image: ImageIcon,
  gif: ImagePlay,
  video: SquarePlay,
  url: LinkIcon,
  post: MessageSquareText,
  note: NotebookText,
  file: FileIcon,
};

const tick = (on: boolean): ReactElement => (
  <span className="sq-menu-check" aria-hidden="true">
    {on ? <Icon icon={Check} size={14} /> : null}
  </span>
);

export interface ShellToolbarProps {
  mode: Mode;
  onMode(mode: Mode): void;
  search: string;
  onSearch(text: string): void;
  searchRef: Ref<HTMLInputElement>;
  size: CardSize;
  onSize(size: CardSize): void;
  /** The library's order and the kinds it shows: one choice for the whole window. */
  order: ItemSort;
  onOrder(order: ItemSort): void;
  kinds: readonly ItemKind[];
  onKinds(kinds: readonly ItemKind[]): void;
  /** The chip's remove button: every kind again. */
  onClearKinds(): void;
  onAdd(): void;
  /** In the Collections mode the one primary action is New collection (board C1 · Collections). */
  onNewCollection?: (() => void) | undefined;
  /** Search and the View menu apply to the library only. */
  libraryControls: boolean;
  /**
   * The tag the library is narrowed to (already cleaned for display), or null. It is shown as a
   * removable token in the search field (recipes §6, §8, §14), so the narrowing is never hidden.
   */
  tag: string | null;
  onClearTag(): void;
}

export const ShellToolbar = memo(function ShellToolbar(p: ShellToolbarProps): ReactElement {
  return (
    <Toolbar
      className="sq-shell-toolbar"
      label="Toolbar"
      start={
        <ModeSwitcher items={MODES} current={p.mode} onNavigate={(id) => p.onMode(id as Mode)} />
      }
      center={
        p.libraryControls ? (
          <SearchField
            label="Search this view"
            // DERIVED: only text search exists in the core today, so the placeholder says so.
            placeholder="Search by text"
            shortcut="⌘F"
            value={p.search}
            onValueChange={p.onSearch}
            // With a kind chip the capsule's clear button shows and clears it too (board R11-2, w6).
            onClear={p.kinds.length > 0 ? p.onClearKinds : undefined}
            inputRef={p.searchRef}
          >
            {p.tag !== null ? (
              <Tag
                className="sq-shell-tag-token"
                onRemove={p.onClearTag}
                removeLabel={`Remove tag ${p.tag}`}
              >
                <span className="sq-shell-tag-token-text">{p.tag}</span>
              </Tag>
            ) : null}
            {p.kinds.length > 0 ? (
              // The chosen kinds are the one sign of the filter (board R11-2, w6); order has none.
              <Tag
                className="sq-shell-tag-token sq-shell-kind-chip"
                onRemove={p.onClearKinds}
                removeLabel={`Remove ${kindsChip(p.kinds)}`}
              >
                <Icon icon={KIND_ICONS[p.kinds[0] as ItemKind]} size={14} />
                <span className="sq-shell-tag-token-text">{kindsChip(p.kinds)}</span>
              </Tag>
            ) : null}
          </SearchField>
        ) : null
      }
      end={
        <ToolbarActions>
          {p.libraryControls ? (
            <Menu>
              <MenuTrigger render={<IconButton label="View" />}>
                <Icon icon={LayoutGrid} />
              </MenuTrigger>
              <MenuContent align="end" className="sq-shell-view-menu">
                <MenuGroup>
                  <MenuGroupLabel>Order</MenuGroupLabel>
                  {ORDERS.map((o) => (
                    <MenuItem
                      key={o}
                      icon={tick(o === p.order)}
                      checked={o === p.order}
                      onClick={() => p.onOrder(o)}
                    >
                      {ORDER_LABELS[o]}
                    </MenuItem>
                  ))}
                </MenuGroup>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>Show</MenuGroupLabel>
                  <MenuItem
                    multiple
                    icon={tick(p.kinds.length === 0)}
                    checked={p.kinds.length === 0}
                    onClick={() => p.kinds.length > 0 && p.onKinds([])}
                  >
                    All kinds
                  </MenuItem>
                  {KINDS.map((k) => {
                    const on = p.kinds.includes(k.id);
                    return (
                      <MenuItem
                        key={k.id}
                        multiple
                        icon={
                          <>
                            {tick(on)}
                            <Icon icon={KIND_ICONS[k.id]} />
                          </>
                        }
                        checked={on}
                        onClick={() =>
                          p.onKinds(on ? p.kinds.filter((x) => x !== k.id) : [...p.kinds, k.id])
                        }
                      >
                        {k.label}
                      </MenuItem>
                    );
                  })}
                </MenuGroup>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>Card size</MenuGroupLabel>
                  {SIZES.map((s) => (
                    <MenuItem
                      key={s.id}
                      icon={tick(s.id === p.size)}
                      checked={s.id === p.size}
                      onClick={() => p.onSize(s.id)}
                    >
                      {s.label}
                    </MenuItem>
                  ))}
                </MenuGroup>
              </MenuContent>
            </Menu>
          ) : null}
          <Tooltip content="No agent is working">
            <IconButton label="Agents: none working">
              <AgentMark />
            </IconButton>
          </Tooltip>
          <Divider />
          {p.onNewCollection ? (
            <Button variant="ink" icon={<Icon icon={Plus} size={14} />} onClick={p.onNewCollection}>
              New collection
            </Button>
          ) : (
            <Button variant="ink" icon={<Icon icon={Plus} size={14} />} onClick={p.onAdd}>
              Add
            </Button>
          )}
        </ToolbarActions>
      }
    />
  );
});
