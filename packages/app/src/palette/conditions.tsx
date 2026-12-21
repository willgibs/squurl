// Round 11, board 3, w9: the palette carries the toolbar's search over (its place, words and
// chips), takes the same typed forms through `@squurl/data`'s conditions, and its first row runs
// the search in the grid. Nothing here reaches the toolbar until a row is chosen.
import type { CollectionID, ItemKind } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type Catalog,
  type Condition,
  choices,
  choose,
  complete,
  conditionName,
  conditionsFilter,
  removeCondition,
  removeLabel,
  searchWords,
  typedForm,
  unreadColor,
} from "@squurl/data";
import { Icon, type PaletteGroup, type PaletteOption, PaletteTile } from "@squurl/ui";
import {
  CalendarDays,
  FolderOpen,
  type LucideIcon,
  Search as SearchIcon,
  TagIcon,
  TagX,
  X,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { KIND_ICONS } from "../shell/ShellToolbar.tsx";
import {
  collectionOf,
  kindsChip,
  placeName,
  queryFor,
  tagOf,
  type ViewId,
} from "../shell/views.ts";

/** A search as the toolbar holds it: its place, its words and its chips, the kinds among them. */
export interface PaletteSearchState {
  view: ViewId;
  words: string;
  conditions: readonly Condition[];
}

export interface PaletteConditionsProps {
  /** The toolbar's search, carried in at each opening. */
  search: PaletteSearchState;
  catalog: Catalog;
  /** A collection's mark (its four colors), as the rail shows it. */
  markOf(id: CollectionID): ReactNode;
  /** Runs a search in the grid. */
  onRunSearch(search: PaletteSearchState): void;
}

const ICONS: Record<"tag" | "added" | "untagged", LucideIcon> = {
  tag: TagIcon,
  added: CalendarDays,
  untagged: TagX,
};
const ORDER: Condition["type"][] = ["tag", "collection", "kinds", "added", "untagged"];
const DEBOUNCE_MS = 120;

const kindsOf = (list: readonly Condition[]): ItemKind[] => {
  const k = list.find((c) => c.type === "kinds");
  return k?.type === "kinds" ? k.kinds : [];
};

function iconOf(c: Condition, markOf: (id: CollectionID) => ReactNode): ReactNode {
  if (c.type === "collection") return markOf(c.id);
  if (c.type === "kinds") return <Icon icon={KIND_ICONS[c.kinds[0] ?? "image"]} size={14} />;
  return (
    <Icon
      icon={ICONS[c.type === "tag" ? "tag" : c.type === "added" ? "added" : "untagged"]}
      size={14}
    />
  );
}

/** One chip, as the search capsule draws it: its name isolated, stopping at 170 px, with its ×. */
function Chip(props: {
  icon: ReactNode;
  name: string;
  label: string;
  onRemove(): void;
}): ReactElement {
  return (
    <span className="sq-tag sq-shell-search-chip" data-removable="">
      {props.icon}
      <bdi className="sq-shell-tag-token-text">{props.name}</bdi>
      <button
        type="button"
        className="sq-unbutton sq-tag-remove"
        aria-label={props.label}
        tabIndex={-1}
        onClick={(e) => e.detail <= 1 && props.onRemove()}
        onMouseDown={(e) => e.preventDefault()}
      >
        <Icon icon={X} size={10} />
      </button>
    </span>
  );
}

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
  const { catalog, markOf, onRunSearch } = p;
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
  const shown = useMemo(
    () =>
      [...conds]
        .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))
        .map((c) => ({
          c,
          name: c.type === "kinds" ? kindsChip(c.kinds) : conditionName(c, catalog),
        }))
        .filter((s): s is { c: Condition; name: string } => s.name !== null),
    [conds, catalog],
  );

  const chipped = shown.length > 0 || tagLabel !== null || placeLabel !== null;
  // The total of the search as it stands in the palette, asked once typing pauses. Only with
  // chips: with words alone the palette is as it was, its first row the first save.
  const query = useMemo(() => {
    if (!started || !chipped || unread) return null;
    const chips = conds.filter((c) => c.type !== "kinds");
    return queryFor(
      view,
      coreWords,
      "newest",
      kindsOf(conds),
      conditionsFilter(chips, { now: new Date() }),
    );
  }, [started, chipped, unread, view, coreWords, conds]);
  const key = query ? JSON.stringify(query) : "";
  const [count, setCount] = useState<{ key: string; total: number } | null>(null);
  useEffect(() => {
    if (!open || !query) return;
    let asked = 0;
    let due: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      due = undefined;
      const n = ++asked;
      client.call("items.query", { ...query, limit: 1 }).then(
        (r) => n === asked && setCount({ key, total: r.total }),
        () => {},
      );
    };
    const soon = () => {
      due ??= setTimeout(ask, DEBOUNCE_MS);
    };
    soon();
    // While the palette is open the answer moves on: a save arrives, and a picture's colors and text
    // are read some time after it, so a count asked too early would stay at what was read by then.
    const off = client.subscribe((e) => {
      if (e.event === "changes" || e.event === "analysis.ready") soon();
    });
    return () => {
      asked++;
      clearTimeout(due);
      off();
    };
  }, [client, open, query, key]);
  const total = count?.key === key ? count.total : null;

  const removeLast = useCallback(() => {
    const last = shown.at(-1);
    if (last) setConds(removeCondition(conds, last.c));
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
          <Chip
            icon={<Icon icon={FolderOpen} size={14} />}
            name={`In ${placeLabel}`}
            label={`In ${placeLabel}. Remove`}
            onRemove={() => setView("all")}
          />
        ) : null}
        {tagLabel !== null ? (
          <Chip
            icon={<Icon icon={TagIcon} size={14} />}
            name={tagLabel}
            label={`Remove tag ${tagLabel}`}
            onRemove={() => setView("all")}
          />
        ) : null}
        {shown.map((s) => (
          <Chip
            key={JSON.stringify(s.c)}
            icon={iconOf(s.c, markOf)}
            name={s.name}
            label={s.c.type === "kinds" ? `Remove ${s.name}` : removeLabel(s.c, s.name)}
            onRemove={() => setConds(removeCondition(conds, s.c))}
          />
        ))}
      </span>
    ) : null;

  /** Rows before the palette's own groups, and what each does. */
  const rows = (run: Map<string, () => void>): PaletteGroup[] => {
    const out: PaletteGroup[] = [];
    if (total !== null) {
      const place = placeName(placeView, placeLabel ?? "");
      run.set("search:run", () => onRunSearch({ view: placeView, words, conditions: conds }));
      out.push({
        id: "search",
        label: "Search",
        options: [
          {
            id: "search:run",
            title: `Show ${total.toLocaleString()} ${total === 1 ? "item" : "items"} in ${place}`,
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
    clearRow,
  };
}
