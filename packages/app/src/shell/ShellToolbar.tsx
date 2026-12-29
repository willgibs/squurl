import type { ItemKind } from "@squurl/api/types";
import {
  AgentCapsule,
  AgentMark,
  Button,
  Divider,
  Icon,
  IconButton,
  Menu,
  MenuTrigger,
  ModeSwitcher,
  Popover,
  PopoverTrigger,
  Toolbar,
  ToolbarActions,
  Tooltip,
} from "@squurl/ui";
import { Plus, SlidersHorizontal } from "lucide-react";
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
import { usePart } from "../lazy.ts";
import { onResize } from "../resize.ts";
import { AgentWords, useAtWork } from "./AgentAtWork.tsx";
import type { AgentsPanelProps } from "./AgentsPanel.tsx";
import type { AgentsAtWork } from "./AgentsPopover.tsx";
import { AgentsPopoverContent } from "./AgentsPopover.tsx";
import { EverythingIcon } from "./everythingIcon.ts";
import { focusIsFree } from "./focus.ts";
import { AGENTS_PAUSED, agentsConnected, agentsWorking } from "./messages.ts";
import { smallPart } from "./parts.ts";
import { SearchCapsule, type SearchConditions } from "./SearchCapsule.tsx";
import { DIVIDER, type ToolbarFold, toolbarFold } from "./toolbarFold.ts";
import type { ViewChoices } from "./ViewMenus.tsx";
import { MODES, type Mode, SEE_EVERYTHING } from "./views.ts";

const PLACES = MODES.map((m) => ({ ...m, href: `#${m.id}` }));

export interface ShellToolbarProps {
  mode: Mode;
  onMode(mode: Mode): void;
  search: string;
  onSearch(text: string): void;
  searchRef: Ref<HTMLInputElement>;
  /** What the View menu chooses on the page that shows; null for no menu. */
  view: ViewChoices | null;
  /** See Everything, where this view holds more than the window shows; null for no button. */
  everything: { on: boolean; toggle(): void } | null;
  /** What is done with everything while it is open, before its button. */
  keep?: ((aside: boolean) => ReactNode) | undefined;
  kinds: readonly ItemKind[];
  onKinds(kinds: readonly ItemKind[]): void;
  /** The chip's remove button: every kind again. */
  onClearKinds(): void;
  /** Absent, there is no Add: the Trash files nothing. */
  onAdd?: (() => void) | undefined;
  /** The one primary action of a mode that makes its own things (New Collection), in Add's place. */
  create?: { label: string; run(): void } | undefined;
  /** The search is the library's only. */
  libraryControls: boolean;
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
  /** Out of the agents popover: Settings, on Agents or on Activity. */
  onOpenAgents: AgentsPanelProps["onOpenPage"];
  /** The search's conditions as chips, its list and its recent searches. */
  conditions: SearchConditions;
  /** No library is open: the places, search, View and Add take no click and no focus. */
  closed?: boolean | undefined;
}

/** The View button; what it opens is a part, and a press before that is here is kept (`Menu`). */
function ViewMenu({ view }: { view: ViewChoices }): ReactElement {
  const [open, setOpen] = useState(false);
  const Content = usePart(smallPart, open)?.ViewMenuContent;
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger render={<IconButton label="View" />}>
        <Icon icon={SlidersHorizontal} />
      </MenuTrigger>
      {Content ? <Content view={view} /> : null}
    </Menu>
  );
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
 * Whether the search, the buttons of everything at once (`walls` of them) and the ink button (Add,
 * New Collection, New Board) fold, measured from the toolbar's own width, not the window's: the rail
 * takes some of that. A hidden probe in the actions capsule finds the toolbar and the capsule. The
 * width of those buttons, and of the ink button with each of its words, is remembered from when they
 * last showed, so the measure is the same folded or not; what was not seen yet shows first, for no
 * frame. Where there is no ink button (the Trash) the capsule is measured as it is.
 */
function useToolbarFold(
  searches: boolean,
  label: string,
  walls: number,
): [Ref<HTMLSpanElement>, Ref<HTMLButtonElement>, ToolbarFold] {
  const probe = useRef<HTMLSpanElement>(null);
  /** One of the wall's buttons, with its gap. */
  const wall = useRef(0);
  const add = useRef<HTMLButtonElement>(null);
  const words = useRef(new Map<string, number>());
  const [fold, setFold] = useState<ToolbarFold>({
    search: false,
    everything: false,
    add: false,
  });
  const measure = useCallback(() => {
    const el = add.current;
    const bar = probe.current?.closest<HTMLElement>(".sq-toolbar");
    const actions = probe.current?.closest(".sq-toolbar-actions");
    if (!bar || !actions) return;
    const width = (x: Element | null) => x?.getBoundingClientRect().width ?? 0;
    if (el && !el.hasAttribute("data-icon-only")) words.current.set(label, width(el));
    // As the start leaves, the buttons and their divider open from nothing, their margins too
    // (start.css). What they will take is known: a button is as wide as it is high. So the fold is the
    // one they come to rest in, and what has no room then never begins to open.
    const height = (x: Element) => x.getBoundingClientRect().height;
    let opening = 0;
    for (const x of actions.querySelectorAll(":scope > .sq-icon-button, :scope > .sq-divider-v")) {
      const { marginLeft, marginRight } = getComputedStyle(x);
      const now = width(x) + Number.parseFloat(marginLeft) + Number.parseFloat(marginRight);
      opening += (x.matches(".sq-divider-v") ? DIVIDER : height(x)) - now;
    }
    const shown = actions.querySelectorAll(".sq-shell-wall-button");
    if (shown[0])
      wall.current =
        height(shown[0]) + (Number.parseFloat(getComputedStyle(actions).columnGap) || 0);
    const everything = walls * wall.current;
    const next = toolbarFold({
      bar: width(bar),
      places: width(bar.firstElementChild),
      gap: Number.parseFloat(getComputedStyle(bar).columnGap) || 0,
      actions:
        width(actions) +
        opening -
        (el ? width(el) - (words.current.get(label) ?? 0) : 0) +
        (walls - shown.length) * wall.current,
      everything,
      searches,
    });
    setFold((f) =>
      f.search === next.search && f.everything === next.everything && f.add === next.add ? f : next,
    );
  }, [searches, label, walls]);
  useLayoutEffect(measure);
  useEffect(() => {
    const bar = probe.current?.closest(".sq-toolbar");
    if (!bar) return;
    const actions = probe.current?.closest(".sq-toolbar-actions");
    return onResize([bar, bar.firstElementChild, actions], measure);
  }, [measure]);
  return [probe, add, { ...fold, add: fold.add && words.current.has(label) }];
}

export const ShellToolbar = memo(function ShellToolbar(p: ShellToolbarProps): ReactElement {
  const closed = p.closed === true;
  const ink = p.create?.label ?? "Add";
  const everything = p.addOnly ? null : p.everything;
  const walls = (p.keep ? 1 : 0) + (everything ? 1 : 0);
  const [probeRef, addRef, fold] = useToolbarFold(p.libraryControls, ink, walls);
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
          onOpenPage={p.onOpenAgents}
          addOnly={p.addOnly === true}
          viewed={p.view !== null && !p.addOnly}
        >
          <Shut closed={closed}>
            <span ref={probeRef} hidden />
            {p.keep?.(fold.everything)}
            {everything && !fold.everything ? (
              <Tooltip content={SEE_EVERYTHING} keys={["⌘", "0"]}>
                <IconButton
                  className="sq-shell-wall-button sq-shell-everything"
                  label={SEE_EVERYTHING}
                  aria-pressed={everything.on}
                  onClick={(e) => e.detail <= 1 && everything.toggle()}
                >
                  <Icon icon={EverythingIcon} />
                </IconButton>
              </Tooltip>
            ) : null}
            {p.view && !p.addOnly ? <ViewMenu key={p.view.of} view={p.view} /> : null}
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
 * The actions capsule with the agents button, which stands there once agents are on or an app is
 * paired (Settings and the palette lead there until then): plain while idle; an ink dot while an
 * app is connected; the pause mark while agents are paused. While an app works the button leaves the
 * capsule for the agent capsule beside it, and the search capsule gives up the width. A click on
 * the button, or on the agent capsule's words, opens the popover, placed under the end of the
 * toolbar so it stays put as the capsule comes and goes.
 */
function AgentsEnd({
  agents: a,
  onOpenPage,
  addOnly,
  viewed,
  children,
}: {
  agents: AgentsAtWork;
  onOpenPage: AgentsPanelProps["onOpenPage"];
  addOnly: boolean;
  /** The View menu is there. */
  viewed: boolean;
  /** The View menu (or nothing), then the one ink button. */
  children: [ReactNode, ReactNode];
}): ReactElement {
  const end = useRef<HTMLDivElement>(null);
  const agentsButton = useRef<HTMLButtonElement>(null);
  const capsule = useRef<HTMLElement>(null);
  const { shown, leaving, apps } = useAtWork(a, capsule);
  // Focus on the control that left (the agents button, the capsule's words or Pause) moves to the one
  // that took its place, never to the page.
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was || (was.isConnected && !was.closest("[inert]"))) return;
    focused.current = null;
    if (focusIsFree("[inert]")) agentsButton.current?.focus();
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
    const last = end.current?.lastElementChild;
    return onResize([bar, bar.firstElementChild, last, capsule.current], measure);
  }, [shown, measure]);
  const folded = shown && fit.folded;
  // The agents button is in the capsule, not standing beside it as the agent capsule.
  const agentsIn = (!shown || folded) && (addOnly ? a.state !== "idle" : a.inUse);
  // What it opened goes with it.
  const { open, setOpen } = a;
  useEffect(() => {
    if (open && !agentsIn && !shown) setOpen(false);
  }, [open, agentsIn, shown, setOpen]);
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
              <AgentWords apps={apps} name={name} room={folded ? undefined : fit.room} />
            </PopoverTrigger>
          </AgentCapsule>
        ) : null}
        <ToolbarActions>
          {children[0]}
          {!agentsIn ? null : (
            <Tooltip content={tip}>
              <PopoverTrigger
                id={AGENTS}
                ref={agentsButton}
                render={
                  a.state === "idle" ? (
                    <IconButton label="Agents: none working" />
                  ) : (
                    <IconButton label={tip} className="sq-shell-agents-button" />
                  )
                }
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
          {/* A divider only between two: the Trash has no Add, and a page may have nothing before it. */}
          {children[1] ? (
            <>
              {viewed || agentsIn ? <Divider /> : null}
              {children[1]}
            </>
          ) : null}
        </ToolbarActions>
      </div>
      <AgentsPopoverContent
        agents={a}
        onOpenPage={onOpenPage}
        anchor={end}
        finalFocus={agentsButton}
      />
    </Popover>
  );
}
