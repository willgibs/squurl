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
import { Check, LayoutGrid, Plus } from "lucide-react";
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
import { type BoardsViewChoices, BoardsViewMenu } from "./BoardsViewMenu.tsx";
import { type CollectionsViewChoices, CollectionsViewMenu } from "./CollectionsViewMenu.tsx";
import { KIND_ICONS } from "./kindIcons.ts";
import { AGENTS_PAUSED, agentIsVerb, agentsConnected, agentsWorking } from "./messages.ts";
import { SearchCapsule, type SearchConditions } from "./SearchCapsule.tsx";
import { type ToolbarFold, toolbarFold } from "./toolbarFold.ts";
import {
  ALIKE_LABEL,
  CARD_SIZE_LABELS,
  CARD_SIZES,
  type CardSize,
  CLOSEST_LABEL,
  KINDS,
  MODES,
  type Mode,
  ORDER_LABELS,
  ORDERS,
  type ViewOrder,
} from "./views.ts";

const PLACES = MODES.map((m) => ({ ...m, href: `#${m.id}` }));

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
  /** Absent, there is no Add: the Trash files nothing. */
  onAdd?: (() => void) | undefined;
  /** The one primary action of a mode that makes its own things (New Collection), in Add's place. */
  create?: { label: string; run(): void } | undefined;
  /** Search, and the View menu's kinds and orders, apply to the library only. */
  libraryControls: boolean;
  /** On the Collections page, what its own View menu chooses. */
  collectionsView?: CollectionsViewChoices | undefined;
  /** The same on the Boards page. */
  boardsView?: BoardsViewChoices | undefined;
  /**
   * The start shows: the capsule holds Add alone, with the agents button once an app is connected.
   * The places and the search keep their room, hidden (start.css).
   */
  addOnly?: boolean | undefined;
  /**
   * The tag the library is narrowed to (already cleaned for display), or null. It is shown as a
   * removable token in the search field, so the narrowing is never hidden.
   */
  tag: string | null;
  onClearTag(): void;
  /** Agent apps: connected, working or paused, and what they just did. */
  agents: AgentsAtWork;
  /** "Open Agents Page": Settings, on Agents. */
  onOpenAgentsPage(): void;
  /** The search's conditions as chips, its list and its recent searches. */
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
 * Whether the search and the ink button (Add, New Collection, New Board) fold, measured from the
 * toolbar's own width, not the window's: the rail takes some of that. A hidden probe in the actions
 * capsule finds the toolbar and the capsule. The button's width with each of its words is remembered
 * from when it last showed them, so the measure is the same folded or not; words not seen yet show
 * first, for no frame. Where there is no button (the Trash) the capsule is measured as it is.
 */
function useToolbarFold(
  searches: boolean,
  label: string,
): [Ref<HTMLSpanElement>, Ref<HTMLButtonElement>, ToolbarFold] {
  const probe = useRef<HTMLSpanElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const words = useRef(new Map<string, number>());
  const [fold, setFold] = useState<ToolbarFold>({ search: false, add: false });
  const measure = useCallback(() => {
    const el = add.current;
    const bar = probe.current?.closest<HTMLElement>(".sq-toolbar");
    const actions = probe.current?.closest(".sq-toolbar-actions");
    if (!bar || !actions) return;
    const width = (x: Element | null) => x?.getBoundingClientRect().width ?? 0;
    if (el && !el.hasAttribute("data-icon-only")) words.current.set(label, width(el));
    const next = toolbarFold({
      bar: width(bar),
      places: width(bar.firstElementChild),
      gap: Number.parseFloat(getComputedStyle(bar).columnGap) || 0,
      actions: width(actions) - (el ? width(el) - (words.current.get(label) ?? 0) : 0),
      searches,
    });
    setFold((f) => (f.search === next.search && f.add === next.add ? f : next));
  }, [searches, label]);
  useLayoutEffect(measure);
  useEffect(() => {
    const bar = probe.current?.closest(".sq-toolbar");
    if (!bar) return;
    const watch = new ResizeObserver(measure);
    for (const el of [bar, bar.firstElementChild, probe.current?.closest(".sq-toolbar-actions")])
      if (el) watch.observe(el);
    return () => watch.disconnect();
  }, [measure]);
  return [probe, add, { search: fold.search, add: fold.add && words.current.has(label) }];
}

export const ShellToolbar = memo(function ShellToolbar(p: ShellToolbarProps): ReactElement {
  const closed = p.closed === true;
  const ink = p.create?.label ?? "Add";
  const [probeRef, addRef, fold] = useToolbarFold(p.libraryControls, ink);
  const folded = fold.search && p.libraryControls;
  // With its word or as its icon: the second click of a double click must not ask for files, or
  // make another board (a click whose `detail` is above 1 is ignored).
  const add = (e: { detail: number }) => {
    if (e.detail <= 1) (p.create?.run ?? p.onAdd)?.();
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
          <ModeSwitcher items={PLACES} current={p.mode} onNavigate={(id) => p.onMode(id as Mode)} />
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
              tag={p.tag}
              onClearTag={p.onClearTag}
              folded={folded}
            />
          </Shut>
        ) : null
      }
      end={
        <AgentsEnd
          agents={p.agents}
          onOpenAgentsPage={p.onOpenAgentsPage}
          addOnly={p.addOnly === true}
        >
          <Shut closed={closed}>
            <span ref={probeRef} hidden />
            {p.libraryControls && !p.addOnly ? (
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
                    {CARD_SIZES.map((s) => (
                      <MenuItem
                        key={s}
                        icon={tick(s === p.size)}
                        checked={s === p.size}
                        onClick={() => p.onSize(s)}
                      >
                        {CARD_SIZE_LABELS[s]}
                      </MenuItem>
                    ))}
                  </MenuGroup>
                </MenuContent>
              </Menu>
            ) : p.collectionsView ? (
              <CollectionsViewMenu {...p.collectionsView} size={p.size} onSize={p.onSize} />
            ) : p.boardsView ? (
              <BoardsViewMenu {...p.boardsView} />
            ) : null}
          </Shut>
          {p.create || p.onAdd ? (
            <Shut closed={closed}>
              {fold.add ? (
                // Under the second fold point, it is its icon alone.
                <Tooltip content={ink}>
                  <Button
                    ref={addRef}
                    variant="ink"
                    className="sq-shell-add-icon"
                    data-icon-only=""
                    aria-label={ink}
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
                  {ink}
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
 * The actions capsule with the agents button: plain while idle; an ink dot while an app is
 * connected; the pause mark while agents are paused. While an app works the button leaves the
 * capsule for the agent capsule beside it, and the search capsule gives up the width. A click on
 * the button, or on the agent capsule's words, opens the popover, placed under the end of the
 * toolbar so it stays put as the capsule comes and goes.
 */
function AgentsEnd({
  agents: a,
  onOpenAgentsPage,
  addOnly,
  children,
}: {
  agents: AgentsAtWork;
  onOpenAgentsPage: () => void;
  addOnly: boolean;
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
  // The agents button is in the capsule, not standing beside it as the agent capsule.
  const agentsIn = (!shown || folded) && !(addOnly && a.state === "idle");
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
          {!agentsIn ? null : a.state === "idle" ? (
            // Nothing connected: the plain button, which opens nothing.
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
              {addOnly && !agentsIn ? null : <Divider />}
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
