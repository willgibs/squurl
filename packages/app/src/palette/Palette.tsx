// The command palette's contents in the app, loaded on first use (index.tsx owns Cmd+K and
// whether it is open). It finds saves (a few rows of a windowed
// `items.query` with the text filter), collections and tags (already in memory) and the
// registered commands. Nothing is asked of the core until the person types.
import { dateLocale } from "@squurl/api/date-locale";
import type {
  Board,
  BoardID,
  Collection,
  Item,
  ItemID,
  KeptSearch,
  RGB24,
  Tag,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type LibrarySnapshot,
  matchByName,
  type PaletteSaves,
  PaletteSearch,
  paletteText,
  unreadColor,
} from "@squurl/data";
import {
  CommandPalette,
  cleanUntrustedText,
  Icon,
  type PaletteGroup,
  PaletteHint,
  type PaletteOption,
  PaletteThumb,
  PaletteTile,
  PictureMark,
} from "@squurl/ui";
import { Tag as TagIcon } from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { BoardMark } from "../boards/BoardMark.tsx";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { displayName } from "../collections/names.ts";
import { roomOn } from "../grid/tile.ts";
import type { MediaUse } from "../host.ts";
import { SearchMark } from "../searches/SearchMark.tsx";
import { itemName } from "../shell/labels.ts";
import { unreadColorText } from "../shell/messages.ts";
import { type PaletteConditionsProps, usePaletteConditions } from "./conditions.tsx";
import { hereFirst, type Place } from "./here.ts";
import type { Recent } from "./recent.ts";
import { type PaletteCommand, paletteCommands } from "./registry.ts";
import { type ShellCommandActions, useShellCommands } from "./shellCommands.ts";

/** Rows per group while searching (saves are limited by the query itself). */
const SAVES = 5;
const NAMED = 4;
const COMMANDS = 6;
/** Rows of what was opened last, before anything is typed. */
const RECENT_SHOWN = 6;
/** Untrusted names are cut here; the row's ellipsis does the rest. */
const NAME_MAX = 200;

export interface PaletteProps extends PaletteConditionsProps {
  client: CoreClient;
  snap: LibrarySnapshot | null;
  /** An image for a save's thumbnail, or undefined for its colour alone. */
  mediaOf(item: Item, use: MediaUse): string | undefined;
  openItem(id: ItemID): void;
  openCollection(collection: Collection): void;
  openSearch(search: KeptSearch): void;
  openTag(tag: Tag): void;
  /** What was opened last, without what is on screen; and the boards it may name. */
  recent: Recent;
  boards: readonly Board[];
  openBoard(id: BoardID): void;
  /** What is on screen: its commands come first. */
  place: Place;
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The shell's own commands, registered while the palette is mounted. */
  actions: ShellCommandActions;
  /** Closing could not give focus back to what had it (it is gone): focus goes here. */
  onFocusLost?: () => void;
}

const hex = (c: RGB24 | null | undefined): string | undefined =>
  c === null || c === undefined ? undefined : `#${c.toString(16).padStart(6, "0")}`;

const KIND: Record<Item["kind"], string> = {
  image: "image",
  gif: "GIF",
  video: "video",
  url: "web page",
  post: "post",
  note: "note",
  file: "file",
};

const IDLE: PaletteSaves = { text: "", items: [], total: 0 };
const idle = () => IDLE;
const noop = () => () => {};

const clean = (s: string | undefined) => (s ? cleanUntrustedText(s, NAME_MAX) : "");

function dateOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const thisYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(dateLocale(), {
    day: "numeric",
    month: "short",
    ...(thisYear ? {} : { year: "numeric" }),
  });
}

const plural = (n: number, one: string) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

export function Palette({
  client,
  snap,
  mediaOf,
  openItem,
  openCollection,
  openSearch,
  openTag,
  recent,
  boards,
  openBoard,
  place,
  open,
  onOpenChange,
  actions: shellActions,
  onFocusLost,
  ...searchProps
}: PaletteProps): ReactElement {
  useShellCommands(shellActions);
  const cond = usePaletteConditions(client, open, searchProps);
  const value = cond.words;
  // Created in an effect, so StrictMode's mount, unmount, mount gets a live one.
  const [search, setSearch] = useState<PaletteSearch | null>(null);
  useEffect(() => {
    const s = new PaletteSearch(client, { limit: SAVES });
    setSearch(s);
    return () => s.dispose();
  }, [client]);
  const saves: PaletteSaves = useSyncExternalStore(
    search ? search.subscribe : noop,
    search ? search.getSnapshot : idle,
  );
  const commandsVersion = useSyncExternalStore(
    paletteCommands.subscribe,
    paletteCommands.getVersion,
  );

  // Each opening starts with the toolbar's search (usePaletteConditions). The saves are asked for
  // its words without a typed form still being written; before the first frame of an opening, so
  // an empty one never shows the last search's results.
  const coreWords = cond.coreWords;
  useLayoutEffect(() => {
    if (open) search?.setText(coreWords);
  }, [open, search, coreWords]);
  const onValueChange = cond.setWords;

  // The records of the items opened last, read anew at each opening: one may be hidden by now.
  // Until they are here a row has no name, and Return waits.
  const recentIds = recent.ids;
  const [records, setRecords] = useState<ReadonlyMap<string, Item> | null>(null);
  if (!open && records) setRecords(null);
  useEffect(() => {
    if (!open) return;
    const ids = recentIds.filter((id) => id.startsWith("itm_")) as ItemID[];
    let wanted = true;
    const got = (items: readonly Item[]) => {
      if (wanted) setRecords(new Map(items.map((i) => [i.id, i])));
    };
    if (ids.length === 0) got([]);
    else
      client.call("items.get", { ids }).then(
        (answer) => got(answer.items),
        () => got([]),
      );
    return () => {
      wanted = false;
    };
  }, [client, open, recentIds]);

  // What the list shows answers `saves.text`: names and commands are matched against the same
  // text as the saves, so the whole list changes at once when the core answers.
  const text = saves.text;
  const collections = snap?.collections;
  const searches = snap?.searches;
  const tags = snap?.tags;
  const actions = useRef(new Map<string, () => void>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: commandsVersion re-reads the registry; open re-reads `available`.
  const groups = useMemo((): PaletteGroup[] => {
    const run = new Map<string, () => void>();
    const out: PaletteGroup[] = cond.rows(run);
    const names = new Map((collections ?? []).map((c) => [c.id, clean(c.name)]));
    if (!text && !cond.hasChips) {
      const row = (id: string, title: string, detail: string, leading: ReactElement) => ({
        id: `recent:${id}`,
        title,
        detail,
        compact: true,
        leading,
      });
      const options = recentIds.flatMap((id): PaletteOption[] => {
        const c = collections?.find((x) => x.id === id);
        if (c) {
          run.set(`recent:${id}`, () => openCollection(c));
          return [row(id, clean(c.name), "Collection", <CollectionPicture id={c.id} />)];
        }
        const s = searches?.find((x) => x.id === id);
        if (s) {
          run.set(`recent:${id}`, () => openSearch(s));
          return [row(id, clean(s.name), "Search", <SearchMark id={s.id} />)];
        }
        const b = boards.find((x) => x.id === id);
        if (b) {
          run.set(`recent:${id}`, () => openBoard(b.id));
          return [row(id, displayName(b), "Board", <BoardMark board={b} />)];
        }
        if (!id.startsWith("itm_")) return [];
        if (!records) return [row(id, "", "", <PictureMark />)];
        const item = records.get(id);
        if (!item || item.trashedAt !== undefined || item.hiddenAt !== undefined) return [];
        run.set(`recent:${id}`, () => {
          recent.leap();
          openItem(item.id);
        });
        const kind = KIND[item.kind];
        const src = item.kind === "note" ? undefined : mediaOf(item, "mark");
        return [
          row(
            id,
            clean(itemName(item)) || kind,
            `${kind[0]?.toUpperCase()}${kind.slice(1)}`,
            <PictureMark
              src={src}
              color={hex(item.color)}
              pictureStyle={roomOn(item.color)}
              words={!src}
            />,
          ),
        ];
      });
      if (options.length > 0)
        out.push({
          id: "recent",
          label: "Recent",
          options: options.slice(0, RECENT_SHOWN),
          clear: { label: "Clear Recent", onClear: recent.forget },
        });
    }
    if (text && saves.items && saves.items.length > 0) {
      out.push({
        id: "saves",
        label: "Items",
        options: saves.items.map((item): PaletteOption => {
          const id = `save:${item.id}`;
          run.set(id, () => openItem(item.id));
          const where = item.collectionIds
            .map((c) => names.get(c))
            .filter(Boolean)
            .slice(0, 2)
            .join(", ");
          return {
            id,
            // The name its card and the Inspector give it (lane IN1).
            title: clean(itemName(item)) || KIND[item.kind],
            subtitle: [where, KIND[item.kind], dateOf(item.addedAt)].filter(Boolean).join(" · "),
            leading: (
              <PaletteThumb
                color={hex(item.color)}
                src={mediaOf(item, "card")}
                pictureStyle={roomOn(item.color)}
              />
            ),
            hint: "Open",
          };
        }),
      });
    }
    // Under the items, whose first one Return opens: "orange" is a fruit as well.
    const color = text && saves.items ? cond.colorRow(run) : null;
    if (color) out.push(color);
    if (text) {
      const cs = matchByName(collections ?? [], text, (c) => [clean(c.name)], NAMED);
      if (cs.length > 0) {
        out.push({
          id: "collections",
          label: "Collections",
          options: cs.map((c): PaletteOption => {
            const id = `collection:${c.id}`;
            run.set(id, () => openCollection(c));
            return {
              id,
              title: clean(c.name),
              subtitle: `Collection · ${plural(c.itemCount, "item")}`,
              leading: <CollectionPicture id={c.id} className="sq-palette-picture" />,
              hint: "Open",
            };
          }),
        });
      }
      const ss = matchByName(searches ?? [], text, (s) => [clean(s.name)], NAMED);
      if (ss.length > 0) {
        out.push({
          id: "searches",
          label: "Searches",
          options: ss.map((s): PaletteOption => {
            const id = `search:${s.id}`;
            run.set(id, () => openSearch(s));
            return {
              id,
              title: clean(s.name),
              subtitle: "Search",
              leading: <SearchMark id={s.id} className="sq-palette-picture" />,
              hint: "Open",
            };
          }),
        });
      }
      const ts = matchByName(
        (tags ?? []).filter((t) => t.itemCount > 0),
        text,
        (t) => [clean(t.name)],
        NAMED,
      );
      if (ts.length > 0) {
        out.push({
          id: "tags",
          label: "Tags",
          options: ts.map((t): PaletteOption => {
            const id = `tag:${t.id}`;
            run.set(id, () => openTag(t));
            return {
              id,
              title: clean(t.name),
              subtitle: `Tag · ${plural(t.itemCount, "item")}`,
              leading: (
                <PaletteTile>
                  <Icon icon={TagIcon} size={18} />
                </PaletteTile>
              ),
              hint: "Open",
            };
          }),
        });
      }
    }
    const all = paletteCommands.list();
    const cmds: PaletteCommand[] = text
      ? matchByName(all, text, (c) => [c.label, ...(c.keywords ?? [])], COMMANDS)
      : hereFirst(all, place);
    const clear = cond.clearRow(run);
    if (cmds.length > 0 || clear) {
      out.push({
        id: "commands",
        label: "Commands",
        options: [
          ...(clear ? [clear] : []),
          ...cmds.map((c): PaletteOption => {
            const id = `command:${c.id}`;
            run.set(id, c.run);
            return {
              id,
              title: c.label,
              compact: true,
              ...(c.shortcut ? { shortcut: c.shortcut } : {}),
              ...(c.checked ? { checked: c.checked() } : {}),
              ...(c.icon
                ? {
                    leading: (
                      <PaletteTile compact>
                        <Icon icon={c.icon} size={14} />
                      </PaletteTile>
                    ),
                  }
                : {}),
            };
          }),
        ],
      });
    }
    actions.current = run;
    return out;
  }, [
    cond,
    text,
    saves,
    collections,
    searches,
    tags,
    commandsVersion,
    open,
    mediaOf,
    openItem,
    openCollection,
    openSearch,
    openTag,
    recent,
    recentIds,
    records,
    boards,
    openBoard,
    place,
  ]);

  const onChoose = useCallback(
    (option: PaletteOption) => {
      const act = actions.current.get(option.id);
      // Close first, so focus is back where it was before the choice moves it anywhere. The
      // choice's own updates are committed at once too: a choice made once a late answer arrives
      // runs outside any event, and a command that focuses something on the next frame (Search
      // this view) must find it rendered.
      flushSync(() => onOpenChange(false));
      if (act) flushSync(act);
    },
    [onOpenChange],
  );

  const onClose = useCallback(() => onOpenChange(false), [onOpenChange]);
  const unread = unreadColor(text, searchProps.chipContext.catalog);

  return (
    <CommandPalette
      className="sq-shell-palette"
      open={open}
      value={value}
      onValueChange={onValueChange}
      groups={groups}
      match={text}
      pending={paletteText(coreWords) !== text || cond.pending || (!text && !records)}
      partial={saves.coming === true}
      onChoose={onChoose}
      onClose={onClose}
      {...(onFocusLost ? { onFocusLost } : {})}
      // UNDRAWN: the field's placeholder and the no-results line.
      // With chips in the field there is no room for it (NOT DRAWN: w9 always has words).
      placeholder={cond.hasChips ? "" : "Search items, collections, tags and commands"}
      emptyText={
        text && saves.items
          ? unread !== null
            ? unreadColorText(unread)
            : `No results for “${cleanUntrustedText(text, 60)}”`
          : null
      }
      chips={cond.chips}
      onInputKeyDown={cond.onInputKeyDown}
      footer={
        cond.hasChips ? (
          <PaletteHint keys={["⌫"]}>at the start removes the last chip</PaletteHint>
        ) : (
          <>
            <PaletteHint keys={["↑", "↓"]}>Move</PaletteHint>
            <PaletteHint keys={["↵"]}>Open</PaletteHint>
          </>
        )
      }
    />
  );
}
