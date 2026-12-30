// A search is words plus conditions, each condition a chip inside the search field. This file puts the
// field together and takes its keys. What the words mean and the recent searches come from
// `@squurl/data` (conditions.ts), what the list under the field offers from searchOptions.ts.
import type { ItemKind, KeptSearch, RGB24 } from "@squurl/api/types";
import {
  addCondition,
  type Condition,
  colorOf,
  complete,
  type DateSpan,
  FORM_TEXT,
  removeCondition,
  type Search,
  saidColor,
  typedForm,
} from "@squurl/data";
import { Icon, SearchField, Tag, Tooltip } from "@squurl/ui";
import { FolderOpen, SearchCheck, Search as SearchIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePart } from "../lazy.ts";
import { searchIn } from "./labels.ts";
import { usePickList } from "./PickList.tsx";
import { smallPart } from "./parts.ts";
import { SearchChips } from "./SearchChips.tsx";
import { type ChipContext, SearchChip, shownChips } from "./searchChip.tsx";
import { afterForgetting, type SearchOption, searchOptions } from "./searchOptions.ts";
import { searchButtonName, searchCount } from "./toolbarFold.ts";
import { useChipFit } from "./useChipFit.ts";
import { useSaidColor } from "./useSaidColor.ts";
import { useSearchFold } from "./useSearchFold.ts";

/** What the search needs beyond the words and the kinds. */
export interface SearchConditions extends ChipContext {
  /** Every condition but the kinds, which live beside the View menu. */
  chips: readonly Condition[];
  onChips(list: Condition[]): void;
  /** Where it looks: "the library", "the Inbox", or the collection by its name. */
  place: string;
  /** The collection the search starts in, or null. */
  scope: string | null;
  /** Removing the scope widens the same words and chips to the whole library. */
  onClearScope(): void;
  recent: readonly Search[];
  onRemember(search: Search): void;
  /** Forgets one recent search, or all of them: for this library only. */
  onForget(search: Search): void;
  onForgetAll(): void;
  onRestore(search: Search): void;
  /** The words Escape kept as plain words: the core searches them whole. */
  dismissed: string | null;
  onDismissed(words: string | null): void;
  /** From the field to the first of what was found: ↓ with no list open, or Return. */
  onResults?: (() => void) | undefined;
  /** Words, chips and kinds: the capsule's clear button and the no-results button. */
  onClearAll(): void;
  /** "Manage Tags…" at the foot of the list of tags: opens Settings at Tags. */
  onManageTags?: (() => void) | undefined;
  /** The colors that became a Color chip lately, newest first. */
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
  /** The toolbar is too narrow for the field, so the search is a button. */
  folded?: boolean;
}

export function SearchCapsule(p: SearchCapsuleProps): ReactElement {
  const field = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const { dismissed, onDismissed: setDismissed } = p;
  const List = usePart(smallPart, focused)?.SearchList;
  const list = usePickList();
  // The picker of chosen dates, open in place of the list; `words` are the words
  // with the `added:` form it took out of them (Back puts them back), absent when a chip opened it.
  const [dates, setDates] = useState<{ span: DateSpan; words?: string } | null>(null);
  const DatePicker = usePart(smallPart, dates !== null)?.DatePicker;
  // The color popover in the same place; `words` as for the dates.
  const [colors, setColors] = useState<{ words?: string } | null>(null);
  const ColorPopover = usePart(smallPart, colors !== null)?.ColorPopover;
  const picking = dates !== null || colors !== null;
  const folded = p.folded === true;
  const fold = useSearchFold(folded, input);
  const { shut } = fold;

  const conditions: Condition[] =
    p.kinds.length > 0 ? [...p.chips, { type: "kinds", kinds: [...p.kinds] }] : [...p.chips];
  const chips = shownChips(conditions, p);
  const search: Search = { words: p.search, conditions };
  const remove = (c: Condition) => {
    if (c.type === "kinds") p.onClearKinds();
    else p.onChips(removeCondition(p.chips, c));
  };
  const add = (c: Condition) => {
    if (c.type === "kinds") {
      p.onKinds([...p.kinds, ...c.kinds.filter((k) => !p.kinds.includes(k))]);
    } else p.onChips(addCondition(p.chips, c));
  };
  /** Once what had the focus is gone. */
  const toWords = () => requestAnimationFrame(() => input.current?.focus());

  const typed = focused ? typedForm(p.search) : null;
  const said = focused && !typed ? saidColor(p.search, p.chips) : null;
  const color = useSaidColor(p.search, said);
  const empty = focused && emptyOpen && p.search.trim() === "";
  const options = searchOptions({
    typed: dismissed === p.search ? null : typed,
    catalog: p.catalog,
    managesTags: !!p.onManageTags,
    said: color.offered,
    empty: empty ? { kept: p.keptOnes ?? [], recent: p.recent } : null,
  });
  const open = !!List && options.length > 0 && !picking;
  const at = color.offered ? (color.taken ? 0 : -1) : Math.min(list.active, options.length - 1);
  const highlighted = options[at];

  /** Sets the words, with room to type on. */
  const setWords = (words: string) => p.onSearch(words ? `${words} ` : "");
  /** Takes the typed form out of the words. */
  const dropForm = () => setWords(p.search.slice(0, typed?.start).trimEnd());
  const choose = (o: SearchOption) => {
    switch (o.type) {
      case "value":
        dropForm();
        add(o.choice.condition);
        return;
      case "manageTags":
        // The list closes as the field gives up the focus.
        input.current?.blur();
        p.onManageTags?.();
        return;
      case "chooseDates":
        setDates({ span: {}, words: p.search });
        dropForm();
        return;
      case "chooseColor":
        setColors({ words: p.search });
        dropForm();
        return;
      case "said":
        setWords(o.said.words);
        add({ type: "color", color: o.said.color, word: o.said.word });
        return;
      case "kept":
        setEmptyOpen(false);
        p.onOpenKept?.(o.search);
        return;
      case "recent":
        setEmptyOpen(false);
        p.onRestore(o.search);
        return;
      case "form":
        if (o.form === "untagged") add({ type: "untagged" });
        else if (o.form === "color") setColors({});
        else p.onSearch(FORM_TEXT[o.form]);
        setEmptyOpen(false);
        setDismissed(null);
    }
  };
  const forget = (i: number) => {
    const o = options[i];
    if (o?.type !== "recent") return;
    p.onForget(o.search);
    list.setActive(afterForgetting(options, i));
  };

  const onKeys = (e: KeyboardEvent) => {
    const words = input.current;
    if (!field.current || !words) return;
    const controls = [
      ...field.current.querySelectorAll<HTMLElement>(
        ".sq-tag:not([data-collapsed]):not(.sq-shell-search-chip-collapsed) :is(.sq-tag-remove, .sq-shell-search-chip-open), .sq-shell-search-chip-more",
      ),
    ];
    const take = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    // Small across, Escape folds it (after closing its list); its conditions and words stay.
    if (fold.opened && e.key === "Escape" && !open && !picking) {
      take();
      fold.close();
      return;
    }
    if (e.target === words) {
      const atStart = words.selectionStart === 0 && words.selectionEnd === 0;
      const { isComposing } = e.nativeEvent;
      if (said && (e.key === "ArrowDown" || (e.key === "ArrowUp" && at === 0))) {
        take();
        color.move(e.key === "ArrowDown");
      } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        take();
        const step = e.key === "ArrowDown" ? 1 : -1;
        list.setActive((at + step + options.length) % options.length);
      } else if (open && highlighted?.type === "recent" && e.key === "Backspace" && e.metaKey) {
        take();
        if (!e.repeat) forget(at);
      } else if (open && highlighted && e.key === "Enter") {
        take();
        if (!e.repeat) choose(highlighted);
      } else if (
        open &&
        e.key === "Tab" &&
        !e.shiftKey &&
        !e.altKey &&
        typed &&
        highlighted?.type === "value"
      ) {
        // Tab completes the word; with nothing left to complete it moves on, as Shift-Tab and
        // Option-Tab always do, or the keyboard could never leave the field.
        const whole = complete(p.search, typed, highlighted.choice.name);
        if (whole === p.search) return;
        take();
        p.onSearch(whole);
      } else if (open && e.key === "Escape") {
        take();
        setEmptyOpen(false);
        color.decline();
        setDismissed(p.search);
      } else if (e.key === "Enter") {
        color.decline();
        p.onRemember(search);
        // Not the Return that ends a word being composed.
        const asks = p.search.trim() !== "" || chips.length > 0;
        if (asks && !e.repeat && !isComposing) p.onResults?.();
      } else if (e.key === "ArrowDown" && p.search.trim() === "") {
        take();
        setEmptyOpen(true);
      } else if (e.key === "ArrowDown" && p.onResults && !isComposing) {
        take();
        p.onResults();
      } else if (e.key === "Backspace" && atStart && controls.length > 0) {
        take();
        const last = chips.at(-1);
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
    const control = controls[i];
    if (!control) return;
    if (e.key === "ArrowLeft") {
      take();
      controls[Math.max(0, i - 1)]?.focus();
    } else if (e.key === "ArrowRight") {
      take();
      (controls[i + 1] ?? words).focus();
    } else if (
      (e.key === "Backspace" || e.key === "Delete") &&
      !control.classList.contains("sq-shell-search-chip-more")
    ) {
      take();
      // The opener of a date chip removes it as its × does.
      (control.classList.contains("sq-shell-search-chip-open")
        ? control.parentElement?.querySelector<HTMLElement>(".sq-tag-remove")
        : control
      )?.click();
      // Focus stays in the field: the chip before, else the words.
      requestAnimationFrame(() => (controls[i - 1] ?? words).focus());
    }
  };

  const setInput = useCallback(
    (el: HTMLInputElement | null) => {
      input.current = el;
      const ref = p.searchRef;
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as { current: HTMLInputElement | null }).current = el;
    },
    [p.searchRef],
  );
  // Leaving the field keeps a search with words or chips as a recent one, and closes the list.
  const remembered = useRef({ search, remember: p.onRemember });
  remembered.current = { search, remember: p.onRemember };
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

  const keeps = !!p.keeping || p.kept === true;
  // The row for a color comes while a person types: the field keeps its width over it.
  const fit = useChipFit(field, input, { listed: open && !color.offered, keeps });

  // The scope chip shows once a search starts: focus, words or a chip. Kinds
  // alone, chosen in the View menu, leave the field as it is.
  const isScoped = !shut && p.scope !== null && (focused || p.search !== "" || p.chips.length > 0);
  // Folded, the button counts what the search holds: each chip, and the words as one more.
  const count = searchCount(
    chips.length +
      (p.tag !== null ? 1 : 0) +
      (p.scope !== null && (p.search !== "" || p.chips.length > 0) ? 1 : 0),
    p.search,
  );

  return (
    <div
      ref={fold.root}
      className={folded ? "sq-shell-search sq-shell-search-folded" : "sq-shell-search"}
      data-open={fold.opened ? "" : undefined}
    >
      {shut ? (
        <Tooltip content="Search (⌘F)">
          <button
            ref={fold.button}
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
        rootRef={field}
        inputRef={setInput}
        label={searchIn(p.place)}
        // Beside its chip the collection is named already.
        placeholder={isScoped ? "Search" : searchIn(p.place)}
        shortcut="⌘F"
        value={p.search}
        onValueChange={p.onSearch}
        // With a chip the field's clear button shows and clears words and chips.
        onClear={chips.length > 0 || isScoped ? p.onClearAll : undefined}
        shut={shut}
        onKeys={onKeys}
        inputProps={{
          // The field drives the list as a combobox while the list is open.
          ...(open
            ? {
                role: "combobox",
                "aria-expanded": true,
                "aria-controls": `${list.id}-list`,
                "aria-activedescendant": at >= 0 ? `${list.id}-${at}` : undefined,
              }
            : {}),
          onPointerDown: () => setEmptyOpen(true),
          onFocus: () => {
            setFocused(true);
            fold.open();
          },
          // Moving into the picker of dates or the color popover is not leaving the search.
          onBlur: (e) => {
            const panel = fold.root.current?.querySelector(
              ":is(.sq-shell-dates, .sq-shell-colors)",
            );
            if (!panel?.contains(e.relatedTarget)) setFocused(false);
          },
        }}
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
        {isScoped ? (
          <SearchChip
            scope
            icon={<Icon icon={FolderOpen} size={14} />}
            name={`In ${p.scope}`}
            label={`In ${p.scope}. Remove`}
            tip="Remove to search the whole library"
            onRemove={() => {
              p.onClearScope();
              toWords();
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
        {shut ? null : (
          <SearchChips
            ctx={p}
            chips={chips}
            shown={fit.shown}
            liveBatch={p.liveBatch}
            onOpenDates={(span) => setDates({ span })}
            onOpenColors={() => setColors({})}
            onRemove={remove}
            toWords={toWords}
          />
        )}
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
          options={options}
          at={at}
          ctx={p}
          typed={typed}
          onChoose={choose}
          onForget={forget}
          onForgetAll={p.onForgetAll}
        />
      ) : null}
    </div>
  );
}
