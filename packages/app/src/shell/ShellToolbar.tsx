import type { ItemKind } from "@squurl/api/types";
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
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type AgentsAtWork, AgentsPopoverContent } from "./AgentsPopover.tsx";
import { AGENTS_PAUSED, agentIsVerb, agentsConnected, agentsWorking } from "./messages.ts";
import { SearchCapsule, type SearchConditions } from "./SearchCapsule.tsx";
import { type ToolbarFold, toolbarFold } from "./toolbarFold.ts";
import {
  ALIKE_LABEL,
  type CardSize,
  CLOSEST_LABEL,
  KINDS,
  type Mode,
  ORDER_LABELS,
  ORDERS,
  type ViewOrder,
} from "./views.ts";

const MODES: { id: Mode; label: string; href: string }[] = [
  { id: "library", label: "Library", href: "#library" },
  { id: "collections", label: "Collections", href: "#collections" },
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
  order: ViewOrder;
  onOrder(order: ViewOrder): void;
  /** A "Like" chip is on: "Most Alike" stands first in the Order. */
  alike?: boolean;
  /** A Color chip is on (and no "Like" chip): "Closest Color" stands first in the Order. */
  closest?: boolean;
  kinds: readonly ItemKind[];
  onKinds(kinds: readonly ItemKind[]): void;
  /** The chip's remove button: every kind again. */
  onClearKinds(): void;
  /** Absent, there is no Add: the Trash files nothing (looks pass, fault 7). */
  onAdd?: (() => void) | undefined;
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
  /** "Open Agents Page": Settings, on Agents. */
  onOpenAgentsPage(): void;
  /** The search's conditions as chips, its list and its recent searches (round 11, board 3). */
  conditions: SearchConditions;
  /** No library is open: the places, search, View and Add take no click and no focus. */
  closed?: boolean | undefined;
}

/** What needs a library, made inert and drawn disabled while none is open. */
function Shut({ closed, children }: { closed: boolean; children: ReactNode }): ReactNode {
  return closed ? (
    <div className="sq-shell-closed" inert>
      {children}
    </div>
  ) : (
    children
  );
}

/**
 * Round 15, option C: the fold points, measured from the toolbar's own width as lane AE1's rule
 * 4d does. A hidden probe in the actions capsule finds the toolbar and the capsule; the folds
 * matter only in Library. Add's width with its word is remembered from when it last showed it, so
 * the measure is the same folded or not; where there is no Add (the Trash) the capsule is measured
 * as it is.
 */
function useToolbarFold(on: boolean): [Ref<HTMLSpanElement>, Ref<HTMLButtonElement>, ToolbarFold] {
  const probe = useRef<HTMLSpanElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const word = useRef(0);
  const [fold, setFold] = useState<ToolbarFold>({ search: false, add: false });
  const measure = useCallback(() => {
    const el = add.current;
    const bar = probe.current?.closest<HTMLElement>(".sq-toolbar");
    const actions = probe.current?.closest(".sq-toolbar-actions");
    if (!bar || !actions) return;
    const width = (x: Element | null) => x?.getBoundingClientRect().width ?? 0;
    if (el && !el.hasAttribute("data-icon-only")) word.current = width(el);
    const next = toolbarFold({
      bar: width(bar),
      places: width(bar.firstElementChild),
      gap: Number.parseFloat(getComputedStyle(bar).columnGap) || 0,
      actions: width(actions) - (el ? width(el) - word.current : 0),
    });
    setFold((f) => (f.search === next.search && f.add === next.add ? f : next));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const bar = probe.current?.closest(".sq-toolbar");
    if (!on || !bar) return;
    const watch = new ResizeObserver(measure);
    for (const el of [bar, bar.firstElementChild, probe.current?.closest(".sq-toolbar-actions")])
      if (el) watch.observe(el);
    return () => watch.disconnect();
  }, [on, measure]);
  return [probe, add, on ? fold : { search: false, add: false }];
}

export const ShellToolbar = memo(function ShellToolbar(p: ShellToolbarProps): ReactElement {
  const closed = p.closed === true;
  const [probeRef, addRef, fold] = useToolbarFold(!p.onNewCollection);
  const folded = fold.search && p.libraryControls;
  // Add with its word or as its icon: the second click of a double click must not ask for files
  // again (a click whose `detail` is above 1 is ignored).
  const add = (e: { detail: number }) => {
    if (e.detail <= 1) p.onAdd?.();
  };
  return (
    <Toolbar
      className={
        folded
          ? "sq-shell-toolbar sq-shell-toolbar-folded"
          : p.libraryControls
            ? "sq-shell-toolbar"
            : "sq-shell-toolbar sq-shell-toolbar-bare"
      }
      label="Toolbar"
      start={
        <Shut closed={closed}>
          <ModeSwitcher items={MODES} current={p.mode} onNavigate={(id) => p.onMode(id as Mode)} />
        </Shut>
      }
      center={
        p.libraryControls ? (
          <Shut closed={closed}>
            <SearchCapsule
              {...p.conditions}
              search={p.search}
              onSearch={p.onSearch}
              searchRef={p.searchRef}
              kinds={p.kinds}
              onKinds={p.onKinds}
              onClearKinds={p.onClearKinds}
              kindIcon={KIND_ICONS[p.kinds[0] ?? "image"]}
              tag={p.tag}
              onClearTag={p.onClearTag}
              folded={folded}
            />
          </Shut>
        ) : null
      }
      end={
        <AgentsEnd agents={p.agents} onOpenAgentsPage={p.onOpenAgentsPage}>
          <Shut closed={closed}>
            <span ref={probeRef} hidden />
            {p.libraryControls ? (
              <Menu>
                <MenuTrigger render={<IconButton label="View" />}>
                  <Icon icon={LayoutGrid} />
                </MenuTrigger>
                <MenuContent align="end" className="sq-shell-view-menu">
                  <MenuGroup>
                    <MenuGroupLabel>Order</MenuGroupLabel>
                    {p.alike ? (
                      <MenuItem
                        icon={tick(p.order === "alike")}
                        checked={p.order === "alike"}
                        onClick={() => p.onOrder("alike")}
                      >
                        {ALIKE_LABEL}
                      </MenuItem>
                    ) : null}
                    {p.closest ? (
                      <MenuItem
                        icon={tick(p.order === "nearest_color")}
                        checked={p.order === "nearest_color"}
                        onClick={() => p.onOrder("nearest_color")}
                      >
                        {CLOSEST_LABEL}
                      </MenuItem>
                    ) : null}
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
                      All Kinds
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
          </Shut>
          {p.onNewCollection || p.onAdd ? (
            <Shut closed={closed}>
              {p.onNewCollection ? (
                <Button
                  variant="ink"
                  icon={<Icon icon={Plus} size={14} />}
                  onClick={p.onNewCollection}
                >
                  New Collection
                </Button>
              ) : fold.add ? (
                // Round 15: under the second fold point, Add is its icon alone.
                <Tooltip content="Add">
                  <Button
                    ref={addRef}
                    variant="ink"
                    className="sq-shell-add-icon"
                    data-icon-only=""
                    aria-label="Add"
                    icon={<Icon icon={Plus} size={14} />}
                    onClick={add}
                  />
                </Tooltip>
              ) : (
                <Button
                  ref={addRef}
                  variant="ink"
                  icon={<Icon icon={Plus} size={14} />}
                  onClick={add}
                >
                  Add
                </Button>
              )}
            </Shut>
          ) : null}
        </AgentsEnd>
      }
    />
  );
});

const AGENTS = "sq-agents-button";
const CAPSULE = "sq-agents-capsule";
// The search column's least width (layout.css), and the least an app's name keeps in the capsule.
const SEARCH_LEAST = 200;
const NAME_LEAST = 48;

/**
 * The actions capsule with the agents button (round 12, board 1, option A): idle as built; an ink dot
 * while an app is connected (w4); the pause mark while agents are paused (w5). While an app
 * works the agents button leaves the capsule for the agent capsule beside it (w1, w3), and the search
 * capsule gives up the width. A click on the agents button, or on the agent capsule's words, opens the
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
  const agentsButton = useRef<HTMLButtonElement>(null);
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
  // Focus on the control that left (the agents button, the capsule's words or Pause) moves to the one
  // that took its place, never to the page.
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was || (was.isConnected && !was.closest("[inert]"))) return;
    focused.current = null;
    const at = document.activeElement;
    if (!at || at === document.body || at.closest("[inert]")) agentsButton.current?.focus();
  });
  useEffect(() => {
    const el = end.current;
    if (!el) return;
    const onIn = (e: FocusEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && t.closest(`#${AGENTS}, .sq-agent-capsule`))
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
  // With the search at its least, the room left for the app's name decides: under 48 px (or under
  // the whole name) the capsule folds and the agents button stands for it. The room comes from the
  // toolbar's own width less its parts' least widths, so it is the same folded or not.
  const name = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<{ folded: boolean; room?: number }>({ folded: false });
  const measure = useCallback(() => {
    const box = end.current;
    const cap = capsule.current;
    const bar = box?.closest<HTMLElement>(".sq-toolbar");
    const actions = box?.lastElementChild;
    if (!box || !cap || !bar || !actions) return;
    const width = (el: Element | null | undefined) => el?.getBoundingClientRect().width ?? 0;
    const gap = (el: Element) => Number.parseFloat(getComputedStyle(el).columnGap) || 0;
    const buttonIn = actions.querySelector(`#${AGENTS}`);
    const room =
      width(bar) -
      width(bar.firstElementChild) -
      2 * gap(bar) -
      SEARCH_LEAST -
      (width(cap) - width(name.current)) -
      gap(box) -
      (width(actions) - (buttonIn ? width(buttonIn) + gap(actions) : 0));
    // scrollWidth is whole pixels: one more is never less than the name.
    const whole = name.current ? name.current.scrollWidth + 1 : 0;
    // A capsule fading out never comes back.
    const folded =
      room < Math.min(NAME_LEAST, whole) ||
      (cap.hasAttribute("data-leaving") && cap.hasAttribute("data-folded"));
    setFit((f) => (f.folded === folded && f.room === room ? f : { folded, room }));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const bar = end.current?.closest(".sq-toolbar");
    if (!shown || !bar) return;
    const watch = new ResizeObserver(measure);
    for (const el of [bar, bar.firstElementChild, end.current?.lastElementChild, capsule.current])
      if (el) watch.observe(el);
    return () => watch.disconnect();
  }, [shown, measure]);
  const folded = shown && fit.folded;
  const paused = a.state === "paused";
  // Folded, the agents button says what the capsule would.
  const tip =
    a.state === "connected"
      ? agentsConnected(a.connected)
      : a.state === "working"
        ? agentsWorking(a.working)
        : paused
          ? AGENTS_PAUSED
          : "No agent is working";
  const several = words.current.length > 1;
  const one = words.current.length === 1 ? words.current[0] : undefined;
  const [who, is] = one ? agentIsVerb(one) : [];
  return (
    <Popover
      open={a.open}
      onOpenChange={(open) => a.setOpen(open)}
      triggerId={shown && !folded ? CAPSULE : AGENTS}
    >
      <div className="sq-shell-toolbar-end" ref={end}>
        {shown ? (
          <AgentCapsule
            ref={capsule}
            onPause={a.pause}
            pausing={a.pausing}
            leaving={leaving}
            folded={folded}
          >
            <PopoverTrigger
              id={CAPSULE}
              ref={folded ? undefined : agentsButton}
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
              {one ? (
                <span className="sq-shell-agent-text">
                  <span
                    ref={name}
                    dir="auto"
                    className="sq-shell-agent-name"
                    style={folded || fit.room === undefined ? undefined : { maxWidth: fit.room }}
                  >
                    {who}
                  </span>
                  <span className="sq-shell-agent-verb">{is}</span>
                </span>
              ) : (
                <span className="sq-shell-agent-text">{agentsWorking(words.current)}</span>
              )}
            </PopoverTrigger>
          </AgentCapsule>
        ) : null}
        <ToolbarActions>
          {children[0]}
          {shown && !folded ? null : a.state === "idle" ? (
            // Nothing connected: the plain button, unchanged; it opens nothing (decision 1).
            <Tooltip content={tip}>
              <IconButton id={AGENTS} ref={agentsButton} label="Agents: none working">
                <AgentMark />
              </IconButton>
            </Tooltip>
          ) : (
            <Tooltip content={tip}>
              <PopoverTrigger
                id={AGENTS}
                ref={agentsButton}
                render={<IconButton label={tip} className="sq-shell-agents-button" />}
              >
                <AgentMark />
                {a.state === "connected" || a.state === "working" ? (
                  <span className="sq-shell-agents-button-dot" aria-hidden="true" />
                ) : paused ? (
                  <span className="sq-shell-agents-button-paused" aria-hidden="true">
                    <i />
                    <i />
                  </span>
                ) : null}
              </PopoverTrigger>
            </Tooltip>
          )}
          {/* No primary action (the Trash has no Add): no divider before it either. */}
          {children[1] ? (
            <>
              <Divider />
              {children[1]}
            </>
          ) : null}
        </ToolbarActions>
      </div>
      <AgentsPopoverContent
        agents={a}
        onOpenAgentsPage={onOpenAgentsPage}
        anchor={end}
        finalFocus={agentsButton}
      />
    </Popover>
  );
}
