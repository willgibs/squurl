// Round 11, board 3 (A): a search is words plus conditions, each condition a chip inside the search
// capsule. The typed forms, the list under the capsule and the recent searches come from
// `@squurl/data` (conditions.ts); this file shows them and takes the keys, and SearchList.tsx draws
// the list.
import type { ItemKind, KeptSearch, RGB24 } from "@squurl/api/types";
import {
  addCondition,
  type Choice,
  type Condition,
  choices,
  choose,
  colorBegun,
  colorHex,
  colorOf,
  complete,
  type DateSpan,
  FORM_TEXT,
  FORMS,
  removeCondition,
  removeLabel,
  type Search,
  saidColor,
  spanOf,
  spanTip,
  typedForm,
} from "@squurl/data";
import {
  Icon,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  SearchField,
  Tag,
  Tooltip,
} from "@squurl/ui";
import { FolderOpen, SearchCheck, Search as SearchIcon, X } from "lucide-react";
import {
  type ReactElement,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePart } from "../lazy.ts";
import { onResize } from "../resize.ts";
import { searchIn } from "./labels.ts";
import { batchChipTip } from "./messages.ts";
import { usePickList } from "./PickList.tsx";
import { smallPart } from "./parts.ts";
import type { SearchRow } from "./SearchList.tsx";
import {
  type ChipContext,
  chipIcon,
  chipText,
  chipTip,
  SearchChip,
  type ShownChip,
  shownChips,
} from "./searchChip.tsx";
import { searchButtonName, searchCount } from "./toolbarFold.ts";

/** What the capsule needs beyond the words and the kinds (lane VB's chip). */
export interface SearchConditions extends ChipContext {
  /** Every condition but the kinds, which live beside the View menu. */
  chips: readonly Condition[];
  onChips(list: Condition[]): void;
  /** Where it looks: "the library", "the Inbox", or the collection by its name. */
  place: string;
  /** The collection the search starts in, or null (w7). */
  scope: string | null;
  /** Removing the scope widens the same words and chips to the whole library. */
  onClearScope(): void;
  recent: readonly Search[];
  onRemember(search: Search): void;
  /** Forgets one recent search, or all of them (round 13, w4): for this library only. */
  onForget(search: Search): void;
  onForgetAll(): void;
  onRestore(search: Search): void;
  /** The words Escape kept as plain words (w5): the core searches them whole. */
  dismissed: string | null;
  onDismissed(words: string | null): void;
  /** From the field to the first of what was found: ↓ with no list open, or Return. */
  onResults?: (() => void) | undefined;
  /** Words, chips and kinds: the capsule's clear button and the no-results button. */
  onClearAll(): void;
  /** "Manage Tags…" at the foot of the list of tags: opens Settings at Tags (R16-2). */
  onManageTags?: (() => void) | undefined;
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
  /** The search that shows is a kept one. */
  kept?: boolean | undefined;
  /** The offer to keep the search; null where no search is on that could be. */
  keeping?: { offered: boolean; onKeep(): void } | null | undefined;
  /** Beside a board, where no sidebar lists them: the kept searches the empty field offers. */
  keptOnes?: readonly KeptSearch[] | undefined;
  onOpenKept?: ((kept: KeptSearch) => void) | undefined;
}

export interface SearchCapsuleProps extends SearchConditions {
  search: string;
  onSearch(text: string): void;
  searchRef: Ref<HTMLInputElement>;
  kinds: readonly ItemKind[];
  onKinds(kinds: readonly ItemKind[]): void;
  onClearKinds(): void;
  tag: string | null;
  onClearTag(): void;
  /** Round 15: the toolbar is too narrow for the field, so the search is a button. */
  folded?: boolean;
}

/** The typed words keep at least this much of the capsule (decision 1, c). */
const WORDS_LEAST = 96;
const PLUS_GUESS = 44;
/**
 * The offer's room as the word Keep and as its sign, with the gap before it. It is held there or not,
 * so that the chips stand still as it comes and as it is taken.
 */
const KEEP_ROOM = { word: 54, sign: 32 };
export const CHOOSE = "Choose Dates…";
/** How long a color stands in the words before it is offered: "red" is also the way to "redesign". */
const OFFER_AFTER_MS = 250;
const DECLINED = -1;

/** A "From" chip's tooltip, with the live count and time while its session is the line's. */
function batchTip(c: Extract<Condition, { type: "batch" }>, p: SearchConditions): string {
  const live = p.liveBatch?.batchId === c.batchId ? p.liveBatch : c;
  return batchChipTip(c.clientName, live.items, live.at, p.clock.timeZone, p.clock.locale);
}

export function SearchCapsule(p: SearchCapsuleProps): ReactElement {
  const input = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const { dismissed, onDismissed: setDismissed } = p;
  const List = usePart(smallPart, focused)?.SearchList;
  const [fit, setFit] = useState({
    shown: Number.POSITIVE_INFINITY,
    wide: false,
    keep: "word" as "word" | "sign" | "none",
  });
  const list = usePickList();
  // The picker of chosen dates (round 13, w1), open in place of the list; `words` are the words
  // with the `added:` form it took out of them (Back puts them back), absent when a chip opened it.
  const [dates, setDates] = useState<{ span: DateSpan; words?: string } | null>(null);
  const DatePicker = usePart(smallPart, dates !== null)?.DatePicker;
  // The color popover (round 14) in the same place; `words` as for the dates.
  const [colors, setColors] = useState<{ words?: string } | null>(null);
  const ColorPopover = usePart(smallPart, colors !== null)?.ColorPopover;
  // Round 15: folded, the search is a button until it is opened across the toolbar.
  const folded = p.folded === true;
  const [opened, setOpened] = useState(false);
  const shut = folded && !opened;
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);

  const kindsCondition: Condition | null =
    p.kinds.length > 0 ? { type: "kinds", kinds: [...p.kinds] } : null;
  const ordered = shownChips([...p.chips, ...(kindsCondition ? [kindsCondition] : [])], p);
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
  // A color said in plain words is offered under them. "Orange" is a fruit as well, so the search stays
  // one for words: the row waits a moment, and Return takes it only after an arrow key went to it. Six
  // digits after "#" are nothing but a color: their row is there at once, and taken.
  const said = focused && !typed ? saidColor(p.search, p.chips) : null;
  const color = said?.color;
  /** The color on offer; `DECLINED` when Escape or Return said no to the one in these words. */
  const [offer, setOffer] = useState<RGB24 | null>(null);
  /** What an arrow key last did in these words: went to the row, or left it. */
  const [moved, setMoved] = useState<{ words: string; to: boolean } | null>(null);
  const isHex = said !== null && said.name === colorHex(said.color);
  useEffect(() => {
    if (color === undefined) return;
    const t = setTimeout(() => setOffer((o) => o ?? color), OFFER_AFTER_MS);
    return () => {
      clearTimeout(t);
      setOffer(null);
    };
  }, [color]);
  const offering = said !== null && (offer === said.color || (isHex && offer === null));
  const empty = focused && emptyOpen && p.search.trim() === "" && offered.length === 0;
  const recent = empty ? p.recent : [];
  const keptOnes = (empty && p.keptOnes) || [];
  const rows: SearchRow[] = offered.map((c, i) => ({
    key: `c${i}`,
    choose: () => {
      if (!typed) return;
      const next = choose({ words: p.search, conditions: [] }, typed, c.condition);
      p.onSearch(next.words ? `${next.words} ` : "");
      add(c.condition);
    },
  }));
  // Round 16 (R16-2): "Manage Tags…" last in the list of tags, under a rule. It closes the list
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
  // Round 11 lists "Choose Dates…" last among the dates.
  const choosing =
    typed?.form === "added" &&
    dismissed !== p.search &&
    CHOOSE.toLowerCase().includes(typed.value.trim().toLowerCase());
  // A typed `color:` on its way to six digits offers "Choose a Color…", last (round 14).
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
    for (const s of keptOnes) {
      rows.push({
        key: s.id,
        choose: () => {
          setEmptyOpen(false);
          p.onOpenKept?.(s);
        },
      });
    }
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
  if (offering)
    rows.push({
      key: "said",
      choose: () => {
        p.onSearch(said.words ? `${said.words} ` : "");
        add({ type: "color", color: said.color, word: said.word });
      },
    });
  const open = !!List && rows.length > 0 && dates === null && colors === null;
  const taken = moved?.words === p.search ? moved.to : isHex;
  const at = offering ? (taken ? 0 : -1) : Math.min(list.active, rows.length - 1);
  const recentAt = at - keptOnes.length;
  const onRecent = empty && recentAt >= 0 && recentAt < recent.length;
  // After a remove the highlight goes to the next one, else the one before (round 13, w4).
  const forget = (j: number) => {
    const s = recent[j];
    if (!s) return;
    p.onForget(s);
    const next = recent.length === 1 ? 0 : j < recent.length - 1 ? j : j - 1;
    list.setActive(keptOnes.length + next);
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
    set("aria-activedescendant", open && at >= 0 ? `${list.id}-${at}` : null);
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
    // Small across, Escape folds it (after closing its list); its conditions and words stay.
    if (folded && opened && e.key === "Escape" && !open && dates === null && colors === null) {
      take();
      refocus.current = true;
      setOpened(false);
      return;
    }
    if (e.target === input.current) {
      const atStart = input.current.selectionStart === 0 && input.current.selectionEnd === 0;
      if (said && (e.key === "ArrowDown" || (e.key === "ArrowUp" && at === 0))) {
        take();
        setOffer(said.color);
        setMoved({ words: p.search, to: e.key === "ArrowDown" });
      } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        take();
        const step = e.key === "ArrowDown" ? 1 : -1;
        list.setActive((at + step + rows.length) % rows.length);
      } else if (open && onRecent && e.key === "Backspace" && e.metaKey) {
        take();
        if (!e.repeat) forget(recentAt);
      } else if (open && at >= 0 && e.key === "Enter") {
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
        setOffer(DECLINED);
        setDismissed(p.search);
      } else if (e.key === "Enter") {
        setOffer(DECLINED);
        p.onRemember(all());
        // Not the Return that ends a word being composed.
        const asks = p.search.trim() !== "" || ordered.length > 0;
        if (asks && !e.repeat && !e.isComposing) p.onResults?.();
      } else if (e.key === "ArrowDown" && p.search.trim() === "") {
        take();
        setEmptyOpen(true);
      } else if (e.key === "ArrowDown" && p.onResults && !e.isComposing) {
        take();
        p.onResults();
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
  // Small, a click outside or Tab out folds it. Its own menus ("+N") are not outside.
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
    return onResize([cap], () => setSize(cap.clientWidth));
  }, []);
  const keeps = !!p.keeping || p.kept === true;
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
      if (el === input.current || el.matches(".sq-shell-search-keep")) continue;
      if (el.matches("[data-collapsible], .sq-shell-kind-chip")) chips.push(w);
      else if (el.matches(".sq-shell-search-chip-more")) plus = w;
      else fixed += w + gap;
    }
    const rest = Number.parseFloat(style.getPropertyValue("--sq-search-width")) || 420;
    const need =
      fixed + (keeps ? KEEP_ROOM.word : 0) + chips.reduce((s, w) => s + w + gap, 0) + WORDS_LEAST;
    // The row for a color comes while a person types: the field keeps its width under it.
    const listed = open && !offering;
    const wide = chips.length > 0 ? need > rest || listed : listed;
    const room = cap.clientWidth - fixed - WORDS_LEAST;
    const used = (k: number) =>
      chips.slice(0, k).reduce((s, w) => s + w + gap, 0) + (k < chips.length ? plus + gap : 0);
    const fitting = (px: number) => {
      let k = chips.length;
      while (k > 0 && used(k) > px) k--;
      return k;
    };
    // What is searched for comes before the offer to keep it, which takes no chip's place: it is the
    // word where there is room beside them, else the sign, else only in the menus and on its key.
    const shown = fitting(room);
    const fits = (as: "word" | "sign") => fitting(room - KEEP_ROOM[as]) === shown;
    const keep = !keeps || fits("word") ? "word" : fits("sign") ? "sign" : "none";
    if (shown !== fit.shown || wide !== fit.wide || keep !== fit.keep)
      setFit({ shown, wide, keep });
  });

  const hidden = ordered.slice(Math.min(fit.shown, ordered.length));
  // The board's words for what waits behind "+N" (w3).
  const also = `Also: ${hidden.map((s) => chipText(s.condition, s.name)).join(" · ")}`;
  const chipFor = (s: ShownChip, i: number): ReactElement => {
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
          {chipIcon(s.condition, p)}
          <span className="sq-shell-tag-token-text">{s.name}</span>
        </Tag>
      );
    }
    const span = spanOf(s.condition);
    return (
      <SearchChip
        key={JSON.stringify(s.condition)}
        icon={chipIcon(s.condition, p)}
        name={chipText(s.condition, s.name)}
        label={removeLabel(s.condition, s.name)}
        tip={
          span
            ? spanTip(span, p.clock)
            : s.condition.type === "batch"
              ? batchTip(s.condition, p)
              : chipTip(s.condition, s.name, p)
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
        label={searchIn(p.place)}
        // Beside its chip the collection is named already.
        placeholder={chipsShown ? "Search" : searchIn(p.place)}
        shortcut="⌘F"
        value={p.search}
        onValueChange={p.onSearch}
        // With a chip the capsule's clear button shows and clears words and chips (decision 8).
        onClear={ordered.length > 0 || chipsShown ? p.onClearAll : undefined}
        inputRef={setInput}
        action={
          p.keeping?.offered && !shut && fit.keep !== "none" ? (
            <Tooltip content="Keep This Search (⌘S)">
              <button
                type="button"
                className="sq-unbutton sq-shell-search-keep"
                data-sign={fit.keep === "sign" ? "" : undefined}
                aria-label="Keep"
                aria-keyshortcuts="Meta+S"
                // The words keep the focus until the name takes it.
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => e.detail <= 1 && p.keeping?.onKeep()}
              >
                {fit.keep === "sign" ? <Icon icon={SearchCheck} size={16} /> : "Keep"}
              </button>
            </Tooltip>
          ) : undefined
        }
        className={`${fit.wide && !folded ? "sq-shell-search-wide" : ""} ${keeps ? "sq-shell-search-keeps" : ""}`}
      >
        {chipsShown && p.scope !== null ? (
          <SearchChip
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
            {/* 8 px under the glass, as the list; the chip ends 8 px above its edge. */}
            <MenuContent align="start" sideOffset={16}>
              {hidden.map((s) => (
                <MenuItem
                  key={JSON.stringify(s.condition)}
                  icon={chipIcon(s.condition, p)}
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
      {dates && DatePicker ? (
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
      ) : colors && ColorPopover ? (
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
        <List
          list={list}
          at={at}
          rows={rows}
          ctx={p}
          typed={typed}
          offered={offered}
          managing={managing}
          choosing={choosing}
          colorChoosing={colorChoosing}
          said={offering ? said : null}
          keptOnes={keptOnes}
          recent={recent}
          empty={empty}
          onForget={forget}
          onForgetAll={p.onForgetAll}
        />
      ) : null}
    </div>
  );
}
