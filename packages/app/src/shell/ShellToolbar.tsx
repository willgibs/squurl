import type { ItemKind, ItemSort } from "@squurl/api/types";
import {
  AgentCapsule,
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
  Popover,
  PopoverTrigger,
  SearchField,
  Tag,
  Toolbar,
  ToolbarActions,
  Tooltip,
  tileLetter,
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
import {
  memo,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type AgentsAtWork, AgentsPopoverContent } from "./AgentsPopover.tsx";
import { AGENTS_PAUSED, agentsConnected, agentsWorking } from "./messages.ts";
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
  /** Agent apps: connected, working or paused, and what they just did (round 12, board 1). */
  agents: AgentsAtWork;
  /** "Open Agents page": Settings, on Agents. */
  onOpenAgentsPage(): void;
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
        <AgentsEnd agents={p.agents} onOpenAgentsPage={p.onOpenAgentsPage}>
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
          {p.onNewCollection ? (
            <Button variant="ink" icon={<Icon icon={Plus} size={14} />} onClick={p.onNewCollection}>
              New collection
            </Button>
          ) : (
            <Button variant="ink" icon={<Icon icon={Plus} size={14} />} onClick={p.onAdd}>
              Add
            </Button>
          )}
        </AgentsEnd>
      }
    />
  );
});

const ACORN = "sq-agents-acorn";
const CAPSULE = "sq-agents-capsule";

/**
 * The actions capsule with the acorn (round 12, board 1, option A): idle as built; an ink dot
 * while an app is connected (w4); the pause mark while agents are paused (w5). While an app
 * works the acorn leaves the capsule for the agent capsule beside it (w1, w3), and the search
 * capsule gives up the width. A click on the acorn, or on the agent capsule's words, opens the
 * popover (w6), placed under the end of the toolbar so it stays put as the capsule comes and goes.
 */
function AgentsEnd({
  agents: a,
  onOpenAgentsPage,
  children,
}: {
  agents: AgentsAtWork;
  onOpenAgentsPage: () => void;
  /** The View menu (or nothing), then the one ink button. */
  children: [ReactNode, ReactNode];
}): ReactElement {
  const end = useRef<HTMLDivElement>(null);
  const acorn = useRef<HTMLButtonElement>(null);
  // The agent capsule stays through its fade out, with the words it had.
  const working = a.state === "working";
  const [shown, setShown] = useState(working);
  const [leaving, setLeaving] = useState(false);
  const words = useRef(a.working);
  if (working) words.current = a.working;
  const capsule = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (working) {
      setShown(true);
      setLeaving(false);
    } else if (shown) {
      setLeaving(true);
    }
  }, [working, shown]);
  // Without a fade (Reduce Motion) it leaves at once; otherwise when its fade ends.
  useLayoutEffect(() => {
    if (!leaving) return;
    const el = capsule.current;
    if (!el || getComputedStyle(el).animationName === "none") {
      setShown(false);
      setLeaving(false);
      return;
    }
    const done = () => {
      setShown(false);
      setLeaving(false);
    };
    el.addEventListener("animationend", done, { once: true });
    const t = setTimeout(done, 1000);
    return () => {
      el.removeEventListener("animationend", done);
      clearTimeout(t);
    };
  }, [leaving]);
  // Focus on the control that left (the acorn, the capsule's words or Pause) moves to the one
  // that took its place, never to the page.
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was || was.isConnected) return;
    focused.current = null;
    const at = document.activeElement;
    if (!at || at === document.body) acorn.current?.focus();
  });
  useEffect(() => {
    const el = end.current;
    if (!el) return;
    const onIn = (e: FocusEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && t.closest(`#${ACORN}, .sq-agent-capsule`))
        focused.current = t;
    };
    const onOut = (e: FocusEvent) => {
      const t = e.target;
      queueMicrotask(() => {
        if (focused.current === t && t instanceof HTMLElement && t.isConnected) {
          focused.current = null;
        }
      });
    };
    el.addEventListener("focusin", onIn);
    el.addEventListener("focusout", onOut);
    return () => {
      el.removeEventListener("focusin", onIn);
      el.removeEventListener("focusout", onOut);
    };
  }, []);
  const paused = a.state === "paused";
  const tip =
    a.state === "connected"
      ? agentsConnected(a.connected)
      : paused
        ? AGENTS_PAUSED
        : "No agent is working";
  const several = words.current.length > 1;
  return (
    <Popover
      open={a.open}
      onOpenChange={(open) => a.setOpen(open)}
      triggerId={shown ? CAPSULE : ACORN}
    >
      <div className="sq-shell-toolbar-end" ref={end}>
        {shown ? (
          <AgentCapsule ref={capsule} onPause={a.pause} pausing={a.pausing} leaving={leaving}>
            <PopoverTrigger
              id={CAPSULE}
              ref={acorn}
              render={<button type="button" className="sq-unbutton sq-shell-agent-words" />}
            >
              <AgentMark working />
              {several ? (
                <span className="sq-shell-agent-tiles" aria-hidden="true">
                  {words.current.slice(0, 3).map((w) => (
                    <span key={w.clientId} className="sq-activity-tile">
                      {tileLetter(w.name)}
                    </span>
                  ))}
                </span>
              ) : null}
              <span className="sq-shell-agent-text">{agentsWorking(words.current)}</span>
            </PopoverTrigger>
          </AgentCapsule>
        ) : null}
        <ToolbarActions>
          {children[0]}
          {shown ? null : a.state === "idle" ? (
            // Nothing connected: the built acorn, unchanged; it opens nothing (decision 1).
            <Tooltip content={tip}>
              <IconButton id={ACORN} ref={acorn} label="Agents: none working">
                <AgentMark />
              </IconButton>
            </Tooltip>
          ) : (
            <Tooltip content={tip}>
              <PopoverTrigger
                id={ACORN}
                ref={acorn}
                render={<IconButton label={tip} className="sq-shell-acorn" />}
              >
                <AgentMark />
                {a.state === "connected" ? (
                  <span className="sq-shell-acorn-dot" aria-hidden="true" />
                ) : paused ? (
                  <span className="sq-shell-acorn-paused" aria-hidden="true">
                    <i />
                    <i />
                  </span>
                ) : null}
              </PopoverTrigger>
            </Tooltip>
          )}
          <Divider />
          {children[1]}
        </ToolbarActions>
      </div>
      <AgentsPopoverContent
        agents={a}
        onOpenAgentsPage={onOpenAgentsPage}
        anchor={end}
        finalFocus={acorn}
      />
    </Popover>
  );
}
