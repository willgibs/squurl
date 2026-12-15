// Round 11, board 3 (A): a search is words plus conditions, each condition a chip inside the search
// capsule. The typed forms, the list under the capsule and the recent searches come from
// `@squurl/data` (conditions.ts); this file only shows them and takes the keys.
import type { CollectionID, ItemKind, RGB24 } from "@squurl/api/types";
import {
  addCondition,
  type Catalog,
  type Choice,
  type Condition,
  choices,
  choose,
  colorBegun,
  colorHex,
  colorOf,
  complete,
  conditionName,
  type DateSpan,
  FORM_LABELS,
  FORM_TEXT,
  FORMS,
  type Form,
  LIKE_UNTITLED,
  removeCondition,
  removeLabel,
  type Search,
  type SearchClock,
  spanOf,
  spanTip,
  typedForm,
} from "@squurl/data";
import {
  AgentMark,
  Icon,
  Kbd,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  SearchField,
  Tag,
  Tooltip,
} from "@squurl/ui";
import {
  CalendarDays,
  Folder,
  FolderOpen,
  History,
  LayoutGrid,
  type LucideIcon,
  Palette,
  Search as SearchIcon,
  TagIcon,
  TagX,
  X,
} from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ColorPopover } from "./ColorPopover.tsx";
import { DatePicker } from "./DatePicker.tsx";
import { agentName, batchChipTip } from "./messages.ts";
import { marked, usePickList } from "./PickList.tsx";
import { searchButtonName, searchCount } from "./toolbarFold.ts";
import { kindsChip } from "./views.ts";

/** What the capsule needs beyond the words and the kinds (lane VB's chip). */
export interface SearchConditions {
  /** Every condition but the kinds, which live beside the View menu. */
  chips: readonly Condition[];
  onChips(list: Condition[]): void;
  catalog: Catalog;
  /** A collection's mark (its four colors), as the rail shows it. */
  markOf(id: CollectionID): ReactNode;
  /** The collection the search starts in, or null (w7). */
  scope: string | null;
  /** Removing the scope widens the same words and chips to the whole library. */
  onClearScope(): void;
  recent: readonly Search[];
  onRemember(search: Search): void;
  /** Forgets one recent search, or all of them (round 13, w4): for this library only. */
  onForget(search: Search): void;
  onForgetAll(): void;
  /** Today, the time zone and the locale the dates are read and named by. */
  clock: SearchClock;
  onRestore(search: Search): void;
  /** The words Escape kept as plain words (w5): the core searches them whole. */
  dismissed: string | null;
  onDismissed(words: string | null): void;
  /** Words, chips and kinds: the capsule's clear button and the no-results button. */
  onClearAll(): void;
  /** "Manage tags…" at the foot of the list of tags: opens Settings at Tags (R16-2). */
  onManageTags?: (() => void) | undefined;
  /** The picture a "Like" chip stands for (round 14): its title and its card image. */
  like?: { title: string | null; src: string | undefined; color: string } | null | undefined;
  /** The colors that became a Color chip lately, newest first (round 14). */
  recentColors: readonly RGB24[];
  /** The library's colors for the color popover (`library.colors`). */
  loadColors?: (() => Promise<readonly RGB24[]>) | undefined;
  /** The Mac's color sampler; absent in a browser, where its button is left out. */
  sampleColor?: (() => Promise<RGB24 | null>) | undefined;
  /**
   * The live session's batch, as the line under the toolbar counts it: a "From" chip of the same
   * batch reads its count and time from here, not from the moment the chip was added.
   */
  liveBatch?: Extract<Condition, { type: "batch" }> | undefined;
}

export interface SearchCapsuleProps extends SearchConditions {
  search: string;
  onSearch(text: string): void;
  searchRef: Ref<HTMLInputElement>;
  kinds: readonly ItemKind[];
  onKinds(kinds: readonly ItemKind[]): void;
  onClearKinds(): void;
  kindIcon: LucideIcon;
  tag: string | null;
  onClearTag(): void;
  /** Round 15: the toolbar is too narrow for the field, so the search is a button. */
  folded?: boolean;
}

/** The typed words keep at least this much of the capsule (decision 1, c). */
const WORDS_LEAST = 96;
const PLUS_GUESS = 44;
const FORM_ICONS: Record<Form, LucideIcon> = {
  tag: TagIcon,
  in: Folder,
  kind: LayoutGrid,
  added: CalendarDays,
  color: Palette,
  untagged: TagX,
};
// "Tags" and "Added" are the board's; "Collections" is the rail's; the kinds' list has no title.
const TYPED_TITLES: Record<Form, string | undefined> = {
  tag: "Tags",
  in: "Collections",
  kind: undefined,
  added: "Added",
  color: undefined,
  untagged: "Untagged",
};
/** Names heard, never shown, for the lists that carry no title on screen. */
const HEARD_TITLES: Record<Form, string> = {
  tag: "Tags",
  in: "Collections",
  kind: "Kinds",
  added: "Added",
  color: "Colors",
  untagged: "Untagged",
};
const CHOOSE = "Choose dates…";
const CHOOSE_COLOR = "Choose a color…";
const hexOf = (c: RGB24) => `#${colorHex(c)}`;
/** A chip's words: "Color F05A28" for a color (round 14), else its name. */
const chipText = (c: Condition, name: string) =>
  c.type === "color" ? `Color ${name}` : c.type === "batch" ? `From ${name}` : name;
const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

/** A "From" chip's tooltip, with the live count and time while its session is the line's. */
function batchTip(c: Extract<Condition, { type: "batch" }>, p: SearchConditions): string {
  const live = p.liveBatch?.batchId === c.batchId ? p.liveBatch : c;
  return batchChipTip(c.clientName, live.items, live.at, p.clock.timeZone, p.clock.locale);
}

function iconOf(c: Condition, p: SearchConditions, kindIcon: LucideIcon): ReactNode {
  if (c.type === "collection") return p.markOf(c.id);
  if (c.type === "like")
    return (
      <span className="sq-shell-search-chip-thumb" style={{ background: p.like?.color }}>
        {p.like?.src ? (
          <img className="sq-shell-thumb-img" src={p.like.src} alt="" draggable={false} />
        ) : null}
      </span>
    );
  if (c.type === "kinds") return <Icon icon={kindIcon} size={14} />;
  if (c.type === "batch")
    return (
      <span className="sq-shell-search-chip-mark">
        <AgentMark />
      </span>
    );
  if (c.type === "color")
    return <span className="sq-shell-search-chip-swatch" style={{ background: hexOf(c.color) }} />;
  const form: Form = c.type === "tag" ? "tag" : c.type === "added" ? "added" : "untagged";
  return <Icon icon={FORM_ICONS[form]} size={14} />;
}

/** One chip: its name isolated from the line's direction, stopping at 170 px, with its ×. */
function Chip(props: {
  icon: ReactNode;
  name: string;
  label: string;
  tip: string;
  onRemove(): void;
  collapsed?: boolean;
  scope?: boolean;
  /** Chosen dates: a click on the chip opens the picker again, filled. */
  onOpen?(): void;
}): ReactElement {
  return (
    <Tooltip content={props.tip}>
      <span
        className="sq-tag sq-shell-search-chip"
        data-removable=""
        data-scope={props.scope ? "" : undefined}
        data-collapsible={props.scope ? undefined : ""}
        data-collapsed={props.collapsed ? "" : undefined}
      >
        {props.onOpen ? (
          <button
            type="button"
            className="sq-unbutton sq-shell-search-chip-open"
            tabIndex={props.collapsed ? -1 : undefined}
            onClick={(e) => e.detail <= 1 && props.onOpen?.()}
            onMouseDown={(e) => e.preventDefault()}
          >
            {props.icon}
            <bdi className="sq-shell-tag-token-text">{props.name}</bdi>
          </button>
        ) : (
          <>
            {props.icon}
            <bdi className="sq-shell-tag-token-text">{props.name}</bdi>
          </>
        )}
        <button
          type="button"
          className="sq-unbutton sq-tag-remove"
          aria-label={props.label}
          tabIndex={props.collapsed ? -1 : undefined}
          // The second click of a double click lands on the chip that took this one's place.
          onClick={(e) => e.detail <= 1 && props.onRemove()}
          // A pointer leaves focus where it was, in the words.
          onMouseDown={(e) => e.preventDefault()}
        >
          <Icon icon={X} size={10} />
        </button>
      </span>
    </Tooltip>
  );
}

interface Shown {
  condition: Condition;
  name: string;
}

export function SearchCapsule(p: SearchCapsuleProps): ReactElement {
  const input = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const { dismissed, onDismissed: setDismissed } = p;
  const [fit, setFit] = useState({ shown: Number.POSITIVE_INFINITY, wide: false });
  const list = usePickList();
  // The picker of chosen dates (round 13, w1), open in place of the list; `words` are the words
  // with the `added:` form it took out of them (Back puts them back), absent when a chip opened it.
  const [dates, setDates] = useState<{ span: DateSpan; words?: string } | null>(null);
  // The color popover (round 14) in the same place; `words` as for the dates.
  const [colors, setColors] = useState<{ words?: string } | null>(null);
  // Round 15: folded, the search is a button until it is opened across the toolbar.
  const folded = p.folded === true;
  const [opened, setOpened] = useState(false);
  const shut = folded && !opened;
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);

  // The chips in the order shown: tags and collections, the kinds (lane VB's chip), the rest.
  const kindsCondition: Condition | null =
    p.kinds.length > 0 ? { type: "kinds", kinds: [...p.kinds] } : null;
  const ordered: Shown[] = [];
  // The "Like" chip leads (round 14, w5: the tag chip after it).
  const lead: Condition[] = p.chips.filter(
    (c) => c.type === "like" || c.type === "tag" || c.type === "collection" || c.type === "batch",
  );
  for (const c of lead
    .concat(kindsCondition ? [kindsCondition] : [])
    .concat(
      p.chips.filter((c) => c.type === "added" || c.type === "color" || c.type === "untagged"),
    )) {
    const name =
      c.type === "kinds"
        ? kindsChip(p.kinds)
        : c.type === "like"
          ? `Like ${p.like?.title || LIKE_UNTITLED}`
          : c.type === "batch"
            ? agentName(c.clientName)
            : conditionName(c, p.catalog, p.clock);
    if (name !== null) ordered.push({ condition: c, name });
  }
  const all = (): Search => ({
    words: p.search,
    conditions: [...p.chips, ...(kindsCondition ? [kindsCondition] : [])],
  });
  const remove = (c: Condition) => {
    if (c.type === "kinds") p.onClearKinds();
    else p.onChips(removeCondition(p.chips, c));
  };
  const add = (c: Condition) => {
    if (c.type === "kinds") {
      p.onKinds([...p.kinds, ...c.kinds.filter((k) => !p.kinds.includes(k))]);
    } else p.onChips(addCondition(p.chips, c));
  };

  // The list under the capsule: a typed form's values (w5, w6), or an empty search's (w4).
  const typed = focused ? typedForm(p.search) : null;
  const offered: Choice[] = typed && dismissed !== p.search ? choices(typed, p.catalog) : [];
  const empty = focused && emptyOpen && p.search.trim() === "" && offered.length === 0;
  const recent = empty ? p.recent : [];
  type Row = { key: string; choose(): void };
  const rows: Row[] = offered.map((c, i) => ({
    key: `c${i}`,
    choose: () => {
      if (!typed) return;
      const next = choose({ words: p.search, conditions: [] }, typed, c.condition);
      p.onSearch(next.words ? `${next.words} ` : "");
      add(c.condition);
    },
  }));
  // Round 16 (R16-2): "Manage tags…" last in the list of tags, under a rule. It closes the list
  // (the field gives up focus) and opens Settings at Tags.
  const onManageTags = p.onManageTags;
  const managing = typed?.form === "tag" && offered.length > 0 && !!onManageTags;
  if (managing && onManageTags)
    rows.push({
      key: "manage",
      choose: () => {
        input.current?.blur();
        onManageTags();
      },
    });
  // Round 11 lists "Choose dates…" last among the dates.
  const choosing =
    typed?.form === "added" &&
    dismissed !== p.search &&
    CHOOSE.toLowerCase().includes(typed.value.trim().toLowerCase());
  // A typed `color:` on its way to six digits offers "Choose a color…", last (round 14).
  const colorChoosing = !!typed && dismissed !== p.search && colorBegun(typed);
  if (colorChoosing && typed)
    rows.push({
      key: "colors",
      choose: () => {
        setColors({ words: p.search });
        const words = p.search.slice(0, typed.start).trimEnd();
        p.onSearch(words ? `${words} ` : "");
      },
    });
  if (choosing && typed)
    rows.push({
      key: "dates",
      choose: () => {
        setDates({ span: {}, words: p.search });
        const words = p.search.slice(0, typed.start).trimEnd();
        p.onSearch(words ? `${words} ` : "");
      },
    });
  if (empty) {
    recent.forEach((s, i) => {
      rows.push({
        key: `r${i}`,
        choose: () => {
          setEmptyOpen(false);
          p.onRestore(s);
        },
      });
    });
    for (const form of FORMS) {
      rows.push({
        key: `f${form}`,
        choose: () => {
          if (form === "untagged") add({ type: "untagged" });
          else if (form === "color") setColors({});
          else p.onSearch(FORM_TEXT[form]);
          setEmptyOpen(false);
          setDismissed(null);
        },
      });
    }
  }
  const open = rows.length > 0 && dates === null && colors === null;
  const at = Math.min(list.active, rows.length - 1);
  const onRecent = empty && at < recent.length;
  // After a remove the highlight goes to the next one, else the one before (round 13, w4).
  const forget = (j: number) => {
    const s = recent[j];
    if (!s) return;
    p.onForget(s);
    list.setActive(recent.length === 1 ? 0 : j < recent.length - 1 ? j : j - 1);
  };
  // The field drives the list as a combobox while the list is open.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const set = (name: string, value: string | null) =>
      value === null ? el.removeAttribute(name) : el.setAttribute(name, value);
    set("role", open ? "combobox" : null);
    set("aria-expanded", open ? "true" : null);
    set("aria-controls", open ? `${list.id}-list` : null);
    set("aria-activedescendant", open ? `${list.id}-${at}` : null);
  }, [open, at, list.id]);

  // The keys of the field and of the chips (a listener on the capsule runs before the field's own,
  // so Escape with the list open keeps the words).
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const cap = input.current?.closest<HTMLElement>(".sq-search");
    if (!cap || !input.current) return;
    const controls = [
      ...cap.querySelectorAll<HTMLElement>(
        ".sq-tag:not([data-collapsed]):not(.sq-shell-search-chip-collapsed) :is(.sq-tag-remove, .sq-shell-search-chip-open), .sq-shell-search-chip-more",
      ),
    ];
    const take = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    // Opened across, Escape folds it (after closing its list); its conditions and words stay.
    if (folded && opened && e.key === "Escape" && !open && dates === null && colors === null) {
      take();
      refocus.current = true;
      setOpened(false);
      return;
    }
    if (e.target === input.current) {
      const atStart = input.current.selectionStart === 0 && input.current.selectionEnd === 0;
      if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        take();
        const step = e.key === "ArrowDown" ? 1 : -1;
        list.setActive((at + step + rows.length) % rows.length);
      } else if (open && onRecent && e.key === "Backspace" && e.metaKey) {
        take();
        if (!e.repeat) forget(at);
      } else if (open && e.key === "Enter") {
        take();
        if (!e.repeat) rows[at]?.choose();
      } else if (open && e.key === "Tab" && !e.shiftKey && !e.altKey && typed && offered[at]) {
        // Tab completes the word; with nothing left to complete it moves on, as Shift-Tab and
        // Option-Tab always do, or the keyboard could never leave the field.
        const whole = complete(p.search, typed, offered[at].name);
        if (whole === p.search) return;
        take();
        p.onSearch(whole);
      } else if (open && e.key === "Escape") {
        take();
        setEmptyOpen(false);
        setDismissed(p.search);
      } else if (e.key === "Enter") {
        p.onRemember(all());
      } else if (e.key === "ArrowDown" && p.search.trim() === "") {
        take();
        setEmptyOpen(true);
      } else if (e.key === "Backspace" && atStart && controls.length > 0) {
        take();
        const last = ordered.at(-1);
        if (last) remove(last.condition);
        else if (p.tag !== null) p.onClearTag();
        else if (p.scope !== null) p.onClearScope();
      } else if (e.key === "ArrowLeft" && atStart && controls.length > 0) {
        take();
        controls.at(-1)?.focus();
      }
      return;
    }
    const i = controls.indexOf(e.target as HTMLElement);
    if (i < 0) return;
    if (e.key === "ArrowLeft") {
      take();
      controls[Math.max(0, i - 1)]?.focus();
    } else if (e.key === "ArrowRight") {
      take();
      (controls[i + 1] ?? input.current).focus();
    } else if (
      (e.key === "Backspace" || e.key === "Delete") &&
      !controls[i]?.classList.contains("sq-shell-search-chip-more")
    ) {
      take();
      // The opener of a date chip removes it as its × does.
      const el = controls[i];
      (el?.classList.contains("sq-shell-search-chip-open")
        ? el.parentElement?.querySelector<HTMLElement>(".sq-tag-remove")
        : el
      )?.click();
      // Focus stays in the capsule: the chip before, else the words.
      requestAnimationFrame(() => (controls[i - 1] ?? input.current)?.focus());
    }
  };
  // The field gives way to the list's own keys before the capsule's clear-on-Escape runs.
  const setInput = useCallback(
    (el: HTMLInputElement | null) => {
      input.current = el;
      const ref = p.searchRef;
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as { current: HTMLInputElement | null }).current = el;
    },
    [p.searchRef],
  );
  useEffect(() => {
    const cap = input.current?.closest<HTMLElement>(".sq-search");
    const el = input.current;
    if (!cap || !el) return;
    const onKey = (e: KeyboardEvent) => keys.current(e);
    const onDown = () => setEmptyOpen(true);
    const onFocus = () => setFocused(true);
    // Moving into the picker of dates or the color popover is not leaving the search.
    const onBlur = (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      const panel = ":is(.sq-shell-dates, .sq-shell-colors)";
      if (!cap.closest(".sq-shell-search")?.querySelector(panel)?.contains(to)) setFocused(false);
    };
    cap.addEventListener("keydown", onKey);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("focus", onFocus);
    el.addEventListener("blur", onBlur);
    if (document.activeElement === el) setFocused(true);
    return () => {
      cap.removeEventListener("keydown", onKey);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("focus", onFocus);
      el.removeEventListener("blur", onBlur);
    };
  }, []);
  // Round 15: any way into the field opens the folded search (⌘F, the palette, a chip's remove);
  // widened past the fold point, it is the field again.
  const foldedNow = useRef(folded);
  foldedNow.current = folded;
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const onFocus = () => {
      if (foldedNow.current) setOpened(true);
    };
    el.addEventListener("focus", onFocus);
    return () => el.removeEventListener("focus", onFocus);
  }, []);
  useEffect(() => {
    if (!folded) setOpened(false);
  }, [folded]);
  // Opened, a click outside or Tab out folds it. Its own menus ("+N") are not outside.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!folded || !opened || !el) return;
    const outside = (t: EventTarget | null) =>
      t instanceof Node && !el.contains(t) && !(t instanceof Element && t.closest(".sq-menu"));
    const onDown = (e: PointerEvent) => {
      if (outside(e.target)) setOpened(false);
    };
    const onOut = (e: FocusEvent) => {
      if (outside(e.relatedTarget)) setOpened(false);
    };
    // A double click on the button opens it with the first click; the second lands on whatever
    // now lies there (the clear button, a chip's remove) and must neither act nor take the focus.
    const onClick = (e: MouseEvent) => {
      if (e.detail > 1 && e.target !== input.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    el.addEventListener("focusout", onOut);
    el.addEventListener("click", onClick, true);
    el.addEventListener("mousedown", onClick, true);
    return () => {
      el.removeEventListener("mousedown", onClick, true);
      document.removeEventListener("pointerdown", onDown, true);
      el.removeEventListener("focusout", onOut);
      el.removeEventListener("click", onClick, true);
    };
  }, [folded, opened]);
  // Folded and shut, the field stays in the page (so focusing it opens it) but out of the tab
  // order and out of the accessibility tree; Escape gives the focus back to the button.
  useLayoutEffect(() => {
    const cap = input.current?.closest<HTMLElement>(".sq-search");
    if (!cap) return;
    if (shut) cap.setAttribute("aria-hidden", "true");
    else cap.removeAttribute("aria-hidden");
    for (const c of cap.querySelectorAll<HTMLElement>("input, button")) {
      if (shut) c.tabIndex = -1;
      else if (c === input.current || c.classList.contains("sq-search-clear"))
        c.removeAttribute("tabindex");
    }
    if (shut && refocus.current) button.current?.focus();
    refocus.current = false;
  });
  // Leaving the field keeps a search with words or chips as a recent one, and closes the list.
  const remembered = useRef({ search: all(), remember: p.onRemember });
  remembered.current = { search: all(), remember: p.onRemember };
  useEffect(() => {
    if (focused) return;
    setEmptyOpen(false);
    remembered.current.remember(remembered.current.search);
  }, [focused]);
  useEffect(() => {
    if (dismissed !== null && dismissed !== p.search) setDismissed(null);
  }, [dismissed, p.search, setDismissed]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new list starts at its first row.
  useEffect(() => list.setActive(0), [typed?.form, typed?.value, empty]);

  // Decision 1 and 7: the capsule widens when its chips need it (or its list is open); chips that
  // do not fit collapse into "+N" from the last backwards, and the words keep 96 px.
  const [, setSize] = useState(0);
  useEffect(() => {
    const cap = input.current?.closest<HTMLElement>(".sq-search");
    if (!cap) return;
    const ro = new ResizeObserver(() => setSize(cap.clientWidth));
    ro.observe(cap);
    return () => ro.disconnect();
  }, []);
  // Measured after every render.
  useLayoutEffect(() => {
    const cap = input.current?.closest<HTMLElement>(".sq-search");
    if (!cap || !input.current) return;
    const style = getComputedStyle(cap);
    const gap = Number.parseFloat(style.columnGap) || 0;
    const pad = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
    let fixed = pad;
    const chips: number[] = [];
    let plus = PLUS_GUESS;
    for (const el of cap.children) {
      const w = (el as HTMLElement).offsetWidth;
      if (el === input.current) continue;
      if (el.matches("[data-collapsible], .sq-shell-kind-chip")) chips.push(w);
      else if (el.matches(".sq-shell-search-chip-more")) plus = w;
      else fixed += w + gap;
    }
    const rest = Number.parseFloat(style.getPropertyValue("--sq-search-width")) || 420;
    const need = fixed + chips.reduce((s, w) => s + w + gap, 0) + WORDS_LEAST;
    const wide = chips.length > 0 ? need > rest || open : open;
    const room = cap.clientWidth - fixed - WORDS_LEAST;
    let shown = chips.length;
    const used = (k: number) =>
      chips.slice(0, k).reduce((s, w) => s + w + gap, 0) + (k < chips.length ? plus + gap : 0);
    while (shown > 0 && used(shown) > room) shown--;
    if (shown !== fit.shown || wide !== fit.wide) setFit({ shown, wide });
  });

  const hidden = ordered.slice(Math.min(fit.shown, ordered.length));
  // The board's words for what waits behind "+N" (w3).
  const also = `Also: ${hidden.map((s) => chipText(s.condition, s.name)).join(" · ")}`;
  const chipFor = (s: Shown, i: number): ReactElement => {
    const collapsed = i >= fit.shown;
    if (s.condition.type === "kinds") {
      // Lane VB's chip, unchanged; it only learns to collapse with the others.
      return (
        <Tag
          key="kinds"
          className={`sq-shell-tag-token sq-shell-kind-chip${collapsed ? " sq-shell-search-chip-collapsed" : ""}`}
          onRemove={p.onClearKinds}
          removeLabel={`Remove ${s.name}`}
        >
          <Icon icon={p.kindIcon} size={14} />
          <span className="sq-shell-tag-token-text">{s.name}</span>
        </Tag>
      );
    }
    const span = spanOf(s.condition);
    return (
      <Chip
        key={JSON.stringify(s.condition)}
        icon={iconOf(s.condition, p, p.kindIcon)}
        name={chipText(s.condition, s.name)}
        label={removeLabel(s.condition, s.name)}
        tip={
          span
            ? spanTip(span, p.clock)
            : s.condition.type === "batch"
              ? batchTip(s.condition, p)
              : chipText(s.condition, s.name)
        }
        collapsed={collapsed}
        {...(span ? { onOpen: () => setDates({ span }) } : {})}
        {...(s.condition.type === "color" ? { onOpen: () => setColors({}) } : {})}
        onRemove={() => {
          remove(s.condition);
          requestAnimationFrame(() => input.current?.focus());
        }}
      />
    );
  };
  // The scope chip shows once a search starts: focus, words or a chip of this lane (lane VB's
  // kinds alone keep the capsule as it was built).
  const chipsShown =
    !shut && p.scope !== null && (focused || p.search !== "" || p.chips.length > 0);
  // Folded, the button counts what the search holds: each chip, and the words as one more.
  const count = searchCount(
    ordered.length +
      (p.tag !== null ? 1 : 0) +
      (p.scope !== null && (p.search !== "" || p.chips.length > 0) ? 1 : 0),
    p.search,
  );

  return (
    <div
      ref={root}
      className={folded ? "sq-shell-search sq-shell-search-folded" : "sq-shell-search"}
      data-open={folded && opened ? "" : undefined}
    >
      {shut ? (
        <Tooltip content="Search (⌘F)">
          <button
            ref={button}
            type="button"
            className="sq-unbutton sq-glass sq-shell-search-button"
            data-shape="capsule"
            data-pressed={count > 0 ? "" : undefined}
            aria-label={searchButtonName(count)}
            onClick={() => input.current?.focus()}
          >
            <Icon icon={SearchIcon} />
            {count > 0 ? (
              <span className="sq-shell-search-count" aria-hidden="true">
                {count}
              </span>
            ) : null}
          </button>
        </Tooltip>
      ) : null}
      <SearchField
        label="Search this view"
        // DERIVED: only text search exists in the core today, so the placeholder says so.
        placeholder="Search by text"
        shortcut="⌘F"
        value={p.search}
        onValueChange={p.onSearch}
        // With a chip the capsule's clear button shows and clears words and chips (decision 8).
        onClear={ordered.length > 0 || chipsShown ? p.onClearAll : undefined}
        inputRef={setInput}
        {...(fit.wide && !folded ? { className: "sq-shell-search-wide" } : {})}
      >
        {chipsShown && p.scope !== null ? (
          <Chip
            scope
            icon={<Icon icon={FolderOpen} size={14} />}
            name={`In ${p.scope}`}
            label={`In ${p.scope}. Remove`}
            tip="Remove to search the whole library"
            onRemove={() => {
              p.onClearScope();
              requestAnimationFrame(() => input.current?.focus());
            }}
          />
        ) : null}
        {p.tag !== null && !shut ? (
          <Tag
            className="sq-shell-tag-token"
            onRemove={p.onClearTag}
            removeLabel={`Remove tag ${p.tag}`}
          >
            <span className="sq-shell-tag-token-text">{p.tag}</span>
          </Tag>
        ) : null}
        {shut ? null : ordered.map(chipFor)}
        {hidden.length > 0 && !shut ? (
          <Menu>
            <Tooltip content={also}>
              <MenuTrigger
                render={
                  <button
                    type="button"
                    className="sq-unbutton sq-tag sq-shell-search-chip-more"
                    aria-label={also}
                  />
                }
              >
                +{hidden.length}
              </MenuTrigger>
            </Tooltip>
            <MenuContent align="start">
              {hidden.map((s) => (
                <MenuItem
                  key={JSON.stringify(s.condition)}
                  icon={iconOf(s.condition, p, p.kindIcon)}
                  label={removeLabel(s.condition, s.name)}
                  onClick={() => {
                    remove(s.condition);
                    requestAnimationFrame(() => input.current?.focus());
                  }}
                >
                  <bdi className="sq-shell-search-chip-more-name">
                    {chipText(s.condition, s.name)}
                  </bdi>
                  <Icon icon={X} size={12} />
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        ) : null}
      </SearchField>
      {dates ? (
        <DatePicker
          initial={dates.span}
          clock={p.clock}
          onBack={() => {
            if (dates.words !== undefined) p.onSearch(dates.words);
            setDates(null);
            input.current?.focus();
          }}
          onLeave={(to) => {
            setDates(null);
            if (to !== input.current) setFocused(false);
          }}
          onAdd={(span) => {
            const c: Condition = { type: "added", ...span };
            p.onChips(addCondition(p.chips, c));
            setDates(null);
            input.current?.focus();
          }}
        />
      ) : colors ? (
        <ColorPopover
          current={colorOf(p.chips)}
          recent={p.recentColors}
          load={p.loadColors}
          sample={p.sampleColor}
          onChoose={(color) => {
            p.onChips(addCondition(p.chips, { type: "color", color }));
            setColors(null);
            input.current?.focus();
          }}
          onBack={() => {
            if (colors.words !== undefined) p.onSearch(colors.words);
            setColors(null);
            input.current?.focus();
          }}
          onLeave={(to) => {
            setColors(null);
            // A click on nothing that takes the focus gives it back to the field.
            if (to === null) input.current?.focus();
            else if (to !== input.current) setFocused(false);
          }}
        />
      ) : open ? (
        <div
          className="sq-glass sq-menu sq-shell-suggest"
          data-material="overlay"
          onPointerDown={(e) => e.preventDefault()}
        >
          <div
            role="listbox"
            id={`${list.id}-list`}
            // The list's title names it; a list with no title on screen still has a name to hear.
            aria-label={
              typed ? (TYPED_TITLES[typed.form] ?? HEARD_TITLES[typed.form]) : "Suggestions"
            }
          >
            {typed && (offered.length > 0 || choosing) && TYPED_TITLES[typed.form] ? (
              <div className="sq-menu-group-label" role="presentation">
                {TYPED_TITLES[typed.form]}
              </div>
            ) : null}
            {offered.map((c, i) => (
              <Option
                key={rows[i]?.key}
                id={`${list.id}-${i}`}
                on={i === at}
                row={rows[i]}
                list={list}
                i={i}
              >
                <span className="sq-shell-suggest-icon">{iconOf(c.condition, p, p.kindIcon)}</span>
                <bdi className="sq-menu-label">{marked(c.name, typed?.value ?? "")}</bdi>
                {c.count === undefined ? null : (
                  <span className="sq-menu-shortcut">{items(c.count)}</span>
                )}
              </Option>
            ))}
            {managing ? (
              <>
                <div className="sq-menu-separator" role="presentation" />
                <Option
                  id={`${list.id}-${offered.length}`}
                  on={offered.length === at}
                  row={rows[offered.length]}
                  list={list}
                  i={offered.length}
                >
                  {/* No icon (the Inspector's list draws none); the slot keeps the names aligned. */}
                  <span className="sq-shell-suggest-icon" style={{ width: 14 }} />
                  <span className="sq-menu-label">Manage tags…</span>
                </Option>
              </>
            ) : null}
            {choosing ? (
              <Option
                id={`${list.id}-${offered.length}`}
                on={offered.length === at}
                row={rows[offered.length]}
                list={list}
                i={offered.length}
              >
                <span className="sq-shell-suggest-icon">
                  <Icon icon={CalendarDays} size={14} />
                </span>
                <span className="sq-menu-label">{CHOOSE}</span>
              </Option>
            ) : null}
            {colorChoosing ? (
              <Option
                id={`${list.id}-${offered.length}`}
                on={offered.length === at}
                row={rows[offered.length]}
                list={list}
                i={offered.length}
              >
                <span className="sq-shell-suggest-icon">
                  <Icon icon={Palette} size={14} />
                </span>
                <span className="sq-menu-label">{CHOOSE_COLOR}</span>
              </Option>
            ) : null}
            {recent.length > 0 ? (
              <div className="sq-menu-group-label sq-shell-suggest-recent" role="presentation">
                Recent
                <button
                  type="button"
                  className="sq-unbutton sq-shell-suggest-clear"
                  aria-label="Clear recent searches"
                  tabIndex={-1}
                  onClick={(e) => {
                    if (e.detail > 1) return;
                    p.onForgetAll();
                    list.setActive(0);
                  }}
                >
                  Clear
                </button>
              </div>
            ) : null}
            {recent.map((s, j) => {
              const i = offered.length + j;
              return (
                <Option
                  key={rows[i]?.key}
                  id={`${list.id}-${i}`}
                  on={i === at}
                  row={rows[i]}
                  list={list}
                  i={i}
                >
                  <Icon icon={History} />
                  {s.conditions.map((c) => {
                    const name =
                      c.type === "kinds"
                        ? kindsChip(c.kinds)
                        : conditionName(c, p.catalog, p.clock);
                    return (
                      <span key={JSON.stringify(c)} className="sq-tag sq-shell-search-chip">
                        {iconOf(c, p, p.kindIcon)}
                        <bdi className="sq-shell-tag-token-text">
                          {name === null ? null : chipText(c, name)}
                        </bdi>
                      </span>
                    );
                  })}
                  <bdi className="sq-menu-label">{s.words}</bdi>
                  <Tooltip content="Remove from Recent">
                    <button
                      type="button"
                      className="sq-unbutton sq-shell-suggest-forget"
                      aria-label="Remove from Recent"
                      tabIndex={-1}
                      onClick={(e) => {
                        // Never runs the search; the second click of a double click is not a
                        // second remove.
                        e.stopPropagation();
                        if (e.detail <= 1) forget(j);
                      }}
                    >
                      <Icon icon={X} size={12} />
                    </button>
                  </Tooltip>
                </Option>
              );
            })}
            {empty ? (
              <>
                {recent.length > 0 ? (
                  <div className="sq-menu-separator" role="presentation" />
                ) : null}
                <div className="sq-menu-group-label" role="presentation">
                  Add a condition
                </div>
                <div className="sq-shell-suggest-forms" role="presentation">
                  {FORMS.map((form, j) => {
                    const i = recent.length + j;
                    return (
                      <Option
                        key={form}
                        id={`${list.id}-${i}`}
                        on={i === at}
                        row={rows[i]}
                        list={list}
                        i={i}
                        button
                      >
                        <Icon icon={FORM_ICONS[form]} size={14} />
                        {FORM_LABELS[form]}
                      </Option>
                    );
                  })}
                </div>
              </>
            ) : null}
          </div>
          <div className="sq-shell-suggest-foot" aria-hidden="true">
            {onRecent ? (
              <>
                <Kbd variant="key">↵</Kbd> Search <Kbd variant="key">⌘</Kbd>
                <Kbd variant="key">⌫</Kbd> Remove from Recent <Kbd variant="key">esc</Kbd> Close
              </>
            ) : empty ? (
              <>
                Or type
                {FORMS.map((f) => (
                  <Kbd key={f} variant="key">
                    {FORM_TEXT[f]}
                  </Kbd>
                ))}
              </>
            ) : typed?.form === "added" ? (
              <>
                <Kbd variant="key">↵</Kbd> Add <Kbd variant="key">↑</Kbd>
                <Kbd variant="key">↓</Kbd> Move
              </>
            ) : (
              <>
                <Kbd variant="key">↵</Kbd> Add <Kbd variant="key">⇥</Kbd> Complete{" "}
                <Kbd variant="key">esc</Kbd> Keep as words
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Option(props: {
  id: string;
  on: boolean;
  row: { choose(): void } | undefined;
  list: ReturnType<typeof usePickList>;
  i: number;
  button?: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the field.
    // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the field.
    <div
      id={props.id}
      role="option"
      aria-selected={props.on}
      className={props.button ? "sq-unbutton sq-button sq-shell-suggest-form" : "sq-menu-item"}
      data-variant={props.button ? "neutral" : undefined}
      data-size={props.button ? "sm" : undefined}
      data-highlighted={props.on ? "" : undefined}
      onPointerMove={() => !props.on && props.list.setActive(props.i)}
      // The second click of a double click lands on the row that took this one's place.
      onClick={(e) => e.detail <= 1 && props.row?.choose()}
    >
      {props.children}
    </div>
  );
}
