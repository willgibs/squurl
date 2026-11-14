import {
  AgentMark,
  Button,
  Divider,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  ModeSwitcher,
  SearchField,
  Tag,
  Toolbar,
  ToolbarActions,
  Tooltip,
} from "@squurl/ui";
import { Check, LayoutGrid, Plus } from "lucide-react";
import { memo, type ReactElement, type Ref } from "react";
import type { CardSize, Mode } from "./views.ts";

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

export interface ShellToolbarProps {
  mode: Mode;
  onMode(mode: Mode): void;
  search: string;
  onSearch(text: string): void;
  searchRef: Ref<HTMLInputElement>;
  size: CardSize;
  onSize(size: CardSize): void;
  onAdd(): void;
  /** In the Collections mode the one primary action is New collection (board C1 · Collections). */
  onNewCollection?: (() => void) | undefined;
  /** Search and size apply to the library only. */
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
          </SearchField>
        ) : null
      }
      end={
        <ToolbarActions>
          {p.libraryControls ? (
            <Menu>
              <MenuTrigger render={<IconButton label="Card size" />}>
                <Icon icon={LayoutGrid} />
              </MenuTrigger>
              <MenuContent align="end">
                {SIZES.map((s) => (
                  <MenuItem
                    key={s.id}
                    icon={
                      <span className="sq-menu-check" aria-hidden="true">
                        {s.id === p.size ? <Icon icon={Check} size={14} /> : null}
                      </span>
                    }
                    checked={s.id === p.size}
                    onClick={() => p.onSize(s.id)}
                  >
                    {s.label}
                  </MenuItem>
                ))}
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
