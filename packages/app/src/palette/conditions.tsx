// Round 11, board 3, w9: the palette carries the toolbar's search over (its place, words and
// chips), takes the same typed forms through `@squurl/data`'s conditions, and its first row runs
// the search in the grid. Nothing here reaches the toolbar until a row is chosen.
import type { ItemKind } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  addCondition,
  type Condition,
  choices,
  choose,
  colorHex,
  complete,
  conditionsFilter,
  ItemCount,
  type LibraryStore,
  likeOf,
  pictureOf,
  removeCondition,
  removeLabel,
  saidColor,
  searchWords,
  typedForm,
  unreadColor,
} from "@squurl/data";
import {
  cleanUntrustedText,
  Icon,
  type PaletteGroup,
  type PaletteOption,
  PaletteThumb,
  PaletteTile,
} from "@squurl/ui";
import { FolderOpen, Search as SearchIcon, TagIcon, X } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  type ChipContext,
  chipIcon,
  chipText,
  SearchChip,
  shownChips,
} from "../shell/searchChip.tsx";
import { collectionOf, placeName, queryFor, tagOf, type ViewId } from "../shell/views.ts";

/** A search as the toolbar holds it: its place, its words and its chips, the kinds among them. */
export interface PaletteSearchState {
  view: ViewId;
  words: string;
  conditions: readonly Condition[];
}

export interface PaletteConditionsProps {
  /** Says when items change, for the search's total. */
  store: LibraryStore | null;
  /** The toolbar's search, carried in at each opening. */
  search: PaletteSearchState;
  /** What the toolbar's chips are drawn from: the palette draws the same ones. */
  chipContext: ChipContext;
  /** Runs a search in the grid. */
  onRunSearch(search: PaletteSearchState): void;
}

const DEBOUNCE_MS = 120;

const kindsOf = (list: readonly Condition[]): ItemKind[] => {
  const k = list.find((c) => c.type === "kinds");
  return k?.type === "kinds" ? k.kinds : [];
};

export function usePaletteConditions(client: CoreClient, open: boolean, p: PaletteConditionsProps) {
  const [view, setView] = useState<ViewId>(p.search.view);
  const [words, setWords] = useState(p.search.words);
  const [conds, setConds] = useState<readonly Condition[]>(p.search.conditions);
  // Each opening starts from the toolbar's search.
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setView(p.search.view);
      setWords(p.search.words);
      setConds(p.search.conditions);
    }
  }
  const { store, chipContext: ctx, onRunSearch } = p;
  const catalog = ctx.catalog;
  const typed = typedForm(words);
  const offered = typed ? choices(typed, catalog) : [];
  /** The words the core sees: without a typed form still being written. */
  const coreWords = searchWords(words, catalog).trim();
  const started = coreWords !== "" || conds.length > 0;
  // A `color:` that is no color: the palette says what works, with chips as without (its empty
  // line), so neither the search's total ("Show 0 items") nor Clear Conditions is listed.
  const unread = unreadColor(words, catalog) !== null;
  const placeView: ViewId = started ? view : "all";
  const scope = collectionOf(placeView);
  const tag = tagOf(placeView);
  const placeLabel = scope ? (catalog.collections.find((c) => c.id === scope)?.name ?? null) : null;
  const tagLabel = tag ? (catalog.tags.find((t) => t.id === tag)?.name ?? null) : null;
  const shown = useMemo(() => shownChips(conds, ctx), [conds, ctx]);

  const chipped = shown.length > 0 || tagLabel !== null || placeLabel !== null;
  // "More like this" is no filter: its search is the nearest pictures (`items.similar`), so an
  // `items.query` of the other chips would count the whole place.
  const like = likeOf(conds) !== null || pictureOf(conds) !== null;
  // The total of the search as it stands in the palette, asked once typing pauses and again when
  // items change (a picture's colors are read after it is saved), as the grid asks for its rows.
  // Only with chips: with words alone the palette is as it was, its first row the first save.
  const query = useMemo(() => {
    if (!started || !chipped || unread || like) return null;
    const chips = conds.filter((c) => c.type !== "kinds");
    return queryFor(
      view,
      coreWords,
      "newest",
      kindsOf(conds),
      conditionsFilter(chips, { now: new Date() }),
    );
  }, [started, chipped, unread, like, view, coreWords, conds]);
  const key = query ? JSON.stringify(query) : "";
  const [count, setCount] = useState<{ key: string; total: number } | null>(null);
  useEffect(() => {
    if (!open || !query) return;
    const live = new ItemCount(client, query);
    const left = new AbortController();
    const show = () => setCount({ key, total: live.total });
    const t = setTimeout(() => {
      live.page(null, left.signal).then(show, () => {});
    }, DEBOUNCE_MS);
    live.subscribe(show);
    const off = store?.onItemsChanged((change) => live.changed(change));
    return () => {
      left.abort();
      clearTimeout(t);
      off?.();
      live.dispose();
    };
  }, [client, store, open, query, key]);
  const total = count?.key === key ? count.total : null;

  const removeLast = useCallback(() => {
    const last = shown.at(-1);
    if (last) setConds(removeCondition(conds, last.condition));
    else if (tag || scope) setView("all");
  }, [shown, conds, tag, scope]);

  const onInputKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const el = e.target as HTMLInputElement;
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
    if (e.key === "Backspace" && atStart && (shown.length > 0 || tag || scope)) {
      e.preventDefault();
      removeLast();
    } else if (e.key === "Tab" && typed && offered[0]) {
      e.preventDefault();
      setWords(complete(words, typed, offered[0].name));
    } else if (e.key === "Enter" && !e.repeat && typed && offered[0]) {
      // Return makes a chip of the first value, as in the search capsule. NOT DRAWN: the list of
      // values in the palette, so none is shown.
      e.preventDefault();
      const next = choose({ words, conditions: [...conds] }, typed, offered[0].condition);
      setWords(next.words);
      setConds(next.conditions);
    }
  };

  const chips =
    tagLabel !== null || placeLabel !== null || shown.length > 0 ? (
      <span className="sq-shell-palette-chips">
        {placeLabel !== null ? (
          <SearchChip
            untabbed
            icon={<Icon icon={FolderOpen} size={14} />}
            name={`In ${placeLabel}`}
            label={`In ${placeLabel}. Remove`}
            onRemove={() => setView("all")}
          />
        ) : null}
        {tagLabel !== null ? (
          <SearchChip
            untabbed
            icon={<Icon icon={TagIcon} size={14} />}
            name={tagLabel}
            label={`Remove tag ${tagLabel}`}
            onRemove={() => setView("all")}
          />
        ) : null}
        {shown.map((s) => (
          <SearchChip
            key={JSON.stringify(s.condition)}
            untabbed
            icon={chipIcon(s.condition, ctx)}
            name={chipText(s.condition, s.name)}
            label={
              s.condition.type === "kinds" ? `Remove ${s.name}` : removeLabel(s.condition, s.name)
            }
            onRemove={() => setConds(removeCondition(conds, s.condition))}
          />
        ))}
      </span>
    ) : null;

  /** Rows before the palette's own groups, and what each does. */
  const rows = (run: Map<string, () => void>): PaletteGroup[] => {
    const out: PaletteGroup[] = [];
    if (total !== null || (like && !unread)) {
      const place = placeName(placeView, placeLabel ?? "");
      const what =
        total === null
          ? "similar items"
          : `${total.toLocaleString("en-US")} ${total === 1 ? "item" : "items"}`;
      run.set("search:run", () => onRunSearch({ view: placeView, words, conditions: conds }));
      out.push({
        id: "search",
        label: "Search",
        options: [
          {
            id: "search:run",
            title: `Show ${what} in ${place}`,
            compact: true,
            plain: true,
            shortcut: ["↵"],
            leading: (
              <PaletteTile compact>
                <Icon icon={SearchIcon} size={14} />
              </PaletteTile>
            ),
          },
        ],
      });
    }
    return out;
  };

  /** A color said in plain words ("teal", "#2F7D4F"), as the toolbar's search offers it: what has it. */
  const said = typed ? null : saidColor(words, conds);
  const colorRow = (run: Map<string, () => void>): PaletteGroup | null => {
    if (!said) return null;
    run.set("search:color", () =>
      onRunSearch({
        view: placeView,
        words: said.words,
        conditions: addCondition(conds, { type: "color", color: said.color, word: said.word }),
      }),
    );
    return {
      id: "color",
      label: "Color",
      options: [
        {
          id: "search:color",
          title: said.name,
          subtitle: said.words
            ? `Items with this color and “${cleanUntrustedText(said.words, 60)}”`
            : "Items with this color",
          leading: <PaletteThumb color={`#${colorHex(said.color)}`} />,
          hint: "Show",
        },
      ],
    };
  };

  /** "Clear Conditions", listed first among the commands while there are chips. */
  const clearRow = (run: Map<string, () => void>): PaletteOption | null => {
    if (conds.length === 0 || unread) return null;
    run.set("search:clear", () => onRunSearch({ view: placeView, words, conditions: [] }));
    return {
      id: "search:clear",
      title: "Clear Conditions",
      compact: true,
      plain: true,
      leading: (
        <PaletteTile compact>
          <Icon icon={X} size={14} />
        </PaletteTile>
      ),
    };
  };

  return {
    words,
    setWords,
    /** The text the palette's own groups answer. */
    coreWords,
    chips,
    hasChips: chipped,
    /** The first row's total is still being asked for. */
    pending: query !== null && total === null,
    onInputKeyDown,
    rows,
    colorRow,
    clearRow,
  };
}
