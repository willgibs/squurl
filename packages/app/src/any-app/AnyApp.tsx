// Squurl from any app: a small panel over whatever the person is working in. The field, the
// pictures it finds, and one line that says what the keys do. The keyboard stays in the field the
// whole time; the arrows only say which picture Return copies.
import type { Item } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type Catalog, colorHex, LibraryStore, tileOf } from "@squurl/data";
import { Icon, Kbd, watchBars } from "@squurl/ui";
import { Check, Search } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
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
import { fullName } from "../collections/names.ts";
import { dragOutSaves } from "../grid/drop.ts";
import { roomOn } from "../grid/tile.ts";
import { canBeInSight, notInSight } from "../inSight.ts";
import { isAway } from "../place/usePlace.ts";
import { PREFERENCES, perLibrary, readPreference } from "../preferences.ts";
import { addressParts } from "../shell/address.ts";
import { Address, cardText, cardWordsOf } from "../shell/cardWords.tsx";
import { cleanName, itemLabel, itemName, searchIn, spokenLabel, tagName } from "../shell/labels.ts";
import { withVersion } from "../shell/media.ts";
import { useOneEscape } from "../shell/useOneEscape.ts";
import { KINDS } from "../shell/views.ts";
import "./any-app.css";
import type { AnyAppHost } from "./host.ts";
import { aspectOf, inRoom, inRows, standsLarge, type Tile, toward, type Way } from "./rows.ts";
import { PanelSearch, type Shown } from "./search.ts";

const SEARCH = searchIn("the library");
/** Between the pictures, around them, and above a row that has a name. */
const GAP = 8;
const PAD = 12;
const NAME_HEIGHT = 28;
const ROW_HEIGHT = 144;
/** Rows get this low where that shows the last of them whole. */
const ROW_LEAST = 124;
/** Few pictures get rows this tall at most. */
const ROW_MOST = 216;
/** The panel at its largest, what stands above and below the pictures in it, and its least body. */
export const PANEL = { width: 720, height: 440 };
const FIELD = 60;
const FOOT = 40;
const ABOVE = 4;
const LEAST = 112;
const BODY = PANEL.height - FIELD - FOOT;
/** Under the last row, where more was found than is shown. */
const MORE = 28;
/** A press that goes this far takes the picture along. */
const DRAG_FROM = 4;
const ARROWS: Record<string, Way> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

export interface AnyAppProps {
  client: CoreClient;
  host: AnyAppHost;
  now?(): Date;
}

export function AnyApp({ client, host, now }: AnyAppProps): ReactElement {
  useOneEscape();
  const store = useLibrary(client);
  const library = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const search = usePanelSearch(client, host, store, now);
  const shown = useSyncExternalStore(search.subscribe, search.getSnapshot);

  const [text, setText] = useState("");
  /** The keys go to the pictures: Space looks, and the arrows go from one to the next. */
  const [among, setAmong] = useState(false);
  const [at, setAt] = useState(0);
  const [looking, setLooking] = useState(false);
  const [said, setSaid] = useState<{ id: string; ok: boolean; why?: string } | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  /** Return was pressed before the words in the field were answered: it is for what they find. */
  const early = useRef<"copy" | "show" | "keep" | null>(null);
  const [width, body] = useWidth();
  useLayoutEffect(watchBars, []);

  const items = useMemo(() => [...shown.items, ...shown.opened], [shown]);
  const layout = useMemo(() => layoutOf(shown, width - 2 * PAD), [shown, width]);
  const index = Math.min(at, Math.max(0, layout.tiles.length - 1));
  const active = items[layout.tiles[index]?.index ?? -1];

  // What was found is shown, also when a list of the library could not be read.
  const failed =
    shown.state === "failed" || (library.status === "error" && shown.state !== "ready");
  const empty = !failed && shown.state === "ready" && layout.tiles.length === 0;
  const more = shown.total !== null && shown.text !== "" && shown.total > shown.items.length;
  const held = failed || empty ? LEAST : ABOVE + layout.height + PAD + (more ? MORE : 0);
  const waiting = !failed && !empty && layout.tiles.length === 0;
  const wanted =
    waiting || looking ? PANEL.height : FIELD + Math.min(BODY, held) + (failed || empty ? 0 : FOOT);
  const height = useHeight(host, wanted);
  /** The panel was asked for, and what it opens with has come: it is shown once it is drawn. */
  const [opening, setOpening] = useState(false);

  // Another answer begins at its best; the same question asked again keeps the place.
  const [answered, setAnswered] = useState(shown.text);
  if (answered !== shown.text) {
    setAnswered(shown.text);
    setAt(0);
    setAmong(false);
  }

  useEffect(
    () =>
      host.onOpen(() => {
        early.current = null;
        // Done before the first of the keys that waited is typed into the field.
        flushSync(() => {
          setText("");
          setAt(0);
          setAmong(false);
          setLooking(false);
          setSaid(null);
          setDragged(null);
        });
        field.current?.focus();
        host.takesKeys();
        void search.start().then(() => setOpening(true));
      }),
    [host, search],
  );
  useEffect(() => {
    if (!opening || height !== wanted) return;
    setOpening(false);
    frames(1, () => host.drawn());
  }, [host, opening, height, wanted]);

  const pick = useCallback((next: number) => {
    setAt(next);
    setAmong(true);
  }, []);

  const copy = useCallback(
    async (item: Item | undefined) => {
      if (!item) return;
      let ok = await copyOf(host, item);
      if (!ok) {
        // The app can know more of the item than this list does, which hears of a change a moment
        // later (hidden, and shown again): asked for anew, it is to be had or it is not.
        const now = await search.itemNow(item.id);
        ok = now !== undefined && (await copyOf(host, now));
      }
      setSaid({ id: item.id, ok });
      if (ok) host.copied();
    },
    [host, search],
  );
  const keep = useCallback(
    async (item: Item | undefined) => {
      if (!item || !host.keepInSight || !canBeInSight(item)) return;
      const why = await host
        .keepInSight([item.id])
        .then(notInSight, () => "Could not keep it in sight");
      if (why) setSaid({ id: item.id, ok: false, why });
      else host.close();
    },
    [host],
  );
  useEffect(() => {
    const what = early.current;
    if (what === null || shown.text !== search.asked) return;
    early.current = null;
    if (!active) return;
    if (what === "show") host.show(active.id);
    else if (what === "keep") void keep(active);
    else void copy(active);
  }, [shown, search, host, active, copy, keep]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // The keys an input method is still composing with are its own.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const way = ARROWS[e.key];
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (e.key === "Escape") {
      e.preventDefault();
      early.current = null;
      if (looking) setLooking(false);
      else host.close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const alone = !e.metaKey && !e.ctrlKey && !e.shiftKey;
      const what = e.metaKey ? "show" : plain ? "copy" : e.altKey && alone ? "keep" : null;
      if (e.repeat || what === null) return;
      if (search.asked !== shown.text) early.current = what;
      else if (!active) return;
      else if (what === "show") host.show(active.id);
      else if (what === "keep") void keep(active);
      else void copy(active);
    } else if (e.key === "Tab") {
      e.preventDefault();
    } else if ((e.key === " " && among && plain) || (e.key === "y" && e.metaKey)) {
      e.preventDefault();
      if (active && !e.repeat) setLooking((l) => !l);
    } else if (way && plain && layout.tiles.length > 0) {
      if (!among) {
        const end = e.currentTarget.selectionStart === e.currentTarget.value.length;
        if (way === "up" || way === "left" || (way === "right" && !end)) return;
        e.preventDefault();
        pick(way === "right" ? toward(layout.tiles, index, way) : index);
        return;
      }
      e.preventDefault();
      const next = toward(layout.tiles, index, way);
      if (way === "up" && next === index && !looking) setAmong(false);
      else pick(next);
    }
  };

  const drag = async (item: Item, grab: { x: number; y: number }) => {
    if (!host.dragOut) return;
    setDragged(item.id);
    await host.dragOut({ ...dragOutSaves([item.id], () => item, item.id), grab }).catch(() => {});
    setDragged(null);
  };

  const mediaOf = (item: Item, use: "card" | "focus") =>
    withVersion(host.mediaUrl(item, use), store.mediaVersion(item.id));

  return (
    <section
      className="sq-any"
      aria-label="Squurl"
      data-looking={looking || undefined}
      style={{ height }}
    >
      <div className="sq-any-field">
        <span className="sq-any-icon">
          <Icon icon={Search} size={18} />
        </span>
        <input
          ref={field}
          className="sq-any-input"
          type="text"
          role="combobox"
          aria-label={SEARCH}
          aria-expanded={layout.tiles.length > 0}
          aria-controls="sq-any-list"
          aria-activedescendant={active ? `sq-any-${active.id}` : undefined}
          placeholder={SEARCH}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            early.current = null;
            setText(e.target.value);
            setAmong(false);
            setLooking(false);
            search.setText(e.target.value);
          }}
          onKeyDown={onKeyDown}
          onBlur={(e) => e.currentTarget.focus()}
        />
        {shown.text !== "" && text.trim() !== "" && shown.read.length > 0 ? (
          <span className="sq-any-read">
            {shown.read.map((r) => (
              <span key={JSON.stringify(r.condition)} className="sq-any-chip">
                {r.condition.type === "color" ? (
                  <i style={{ background: `#${colorHex(r.condition.color)}` }} />
                ) : null}
                <bdi>{r.name}</bdi>
              </span>
            ))}
          </span>
        ) : null}
      </div>

      <div className="sq-any-body" ref={body}>
        {failed || empty ? (
          <Message
            {...(failed
              ? {
                  title: isAway(library.error)
                    ? "The library is away"
                    : "The library could not be opened",
                }
              : nothing(shown.text))}
          />
        ) : null}
        <div
          id="sq-any-list"
          role="listbox"
          aria-label={shown.text ? "Results" : "Recent"}
          className="sq-any-list"
          style={{ height: layout.height }}
        >
          {layout.names.map((n) => (
            <h2 key={n.name} className="sq-any-name" style={{ top: n.y }}>
              {n.name}
            </h2>
          ))}
          {layout.tiles.map((tile, i) => {
            const item = items[tile.index];
            return item ? (
              <Picture
                key={item.id}
                item={item}
                tile={tile}
                src={mediaOf(item, "card")}
                state={i === index ? (among ? "active" : "first") : undefined}
                said={said?.id === item.id && said.ok}
                away={dragged === item.id}
                onPoint={() => (i === index && among ? undefined : pick(i))}
                onPress={(open) => {
                  pick(i);
                  if (open) host.show(item.id);
                  else void copy(item);
                }}
                onDrag={(grab) => void drag(item, grab)}
              />
            ) : null;
          })}
        </div>
        {more ? (
          <p className="sq-any-more">
            {shown.items.length.toLocaleString("en-US")} of {shown.total?.toLocaleString("en-US")}{" "}
            shown
          </p>
        ) : null}
      </div>

      {looking && active ? (
        <Large
          item={active}
          near={mediaOf(active, "card")}
          src={mediaOf(active, "focus")}
          said={said?.id === active.id && said.ok}
        />
      ) : null}

      {active ? (
        <footer className="sq-any-foot">
          <span className="sq-any-what" role="status">
            {said && !said.ok ? (said.why ?? "Could not copy") : nameOf(active)}
          </span>
          <span className="sq-any-keys">
            <Hint keys={["↩"]} spoken="Return" onPress={() => void copy(active)}>
              Copy
            </Hint>
            <Hint keys={["⌘", "↩"]} spoken="Command Return" onPress={() => host.show(active.id)}>
              Open in Squurl
            </Hint>
            {host.keepInSight && canBeInSight(active) ? (
              <Hint keys={["⌥", "↩"]} spoken="Option Return" onPress={() => void keep(active)}>
                Keep in Sight
              </Hint>
            ) : null}
            {among || looking ? (
              <Hint keys={["Space"]} spoken="Space" onPress={() => setLooking((l) => !l)}>
                {looking ? "Back" : "Look"}
              </Hint>
            ) : null}
          </span>
        </footer>
      ) : null}
      <span className="sq-visually-hidden" role="status">
        {said?.ok ? "Copied" : ""}
      </span>
    </section>
  );
}

/** What the panel says when a text finds nothing, or when there is nothing yet. */
function nothing(text: string): { title: string; text?: string } {
  return text
    ? {
        title: `No results for “${cleanName(text, 60)}”`,
        text: "Try fewer words, or a color: teal, #2F7D4F.",
      }
    : { title: "The library is empty", text: "What you save shows here." };
}

/** An item's name for the foot; a nameless one says what it is and when it was added. */
const nameOf = (item: Item): string => itemName(item) || itemLabel(item);

/** A picture goes as its file and its image, a link as its address, a note as its text. */
async function copyOf(host: AnyAppHost, item: Item): Promise<boolean> {
  try {
    if ((item.kind === "url" || item.kind === "post") && item.url) await host.copyText?.(item.url);
    else if (item.kind === "note") await host.copyText?.(item.note || item.title || "");
    else await host.copyPicture?.([item.id]);
    return true;
  } catch {
    return false;
  }
}

function Message(p: { title: string; text?: string }): ReactElement {
  return (
    <div className="sq-any-message">
      <p>{p.title}</p>
      {p.text ? <p>{p.text}</p> : null}
    </div>
  );
}

function Hint(p: {
  keys: string[];
  spoken: string;
  onPress(): void;
  children: string;
}): ReactElement {
  return (
    // The keyboard stays in the field: a press here does the same and takes no focus.
    <button
      type="button"
      tabIndex={-1}
      className="sq-unbutton sq-any-hint sq-reach"
      onPointerDown={(e) => e.preventDefault()}
      onClick={p.onPress}
    >
      <kbd className="sq-kbd-group" aria-label={p.spoken}>
        {p.keys.map((key) => (
          <Kbd key={key} variant="key">
            {key}
          </Kbd>
        ))}
      </kbd>
      {p.children}
    </button>
  );
}

/** A click this soon after the pointer belongs to it. */
const PRESS_QUIET_MS = 1000;

function Picture(p: {
  item: Item;
  tile: Tile;
  src: string | undefined;
  state: "first" | "active" | undefined;
  said: boolean;
  away: boolean;
  onPoint(): void;
  onPress(open: boolean): void;
  onDrag(grab: { x: number; y: number }): void;
}): ReactElement {
  const { item, tile, src } = p;
  const [failed, setFailed] = useState<string | undefined>();
  const self = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const pointerAt = useRef(Number.NEGATIVE_INFINITY);
  const words = cardWordsOf(item, "small");
  const asWords = words !== null && (words.always || !src || failed === src);
  // biome-ignore lint/correctness/useExhaustiveDependencies: brought into view as it becomes the one.
  useLayoutEffect(() => {
    if (p.state === "active") self.current?.scrollIntoView({ block: "nearest" });
  }, [p.state, tile.y]);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const from = press.current;
    if (!from) {
      if (e.movementX !== 0 || e.movementY !== 0) p.onPoint();
      return;
    }
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_FROM) return;
    press.current = null;
    const box = e.currentTarget.getBoundingClientRect();
    p.onDrag({ x: (from.x - box.x) / box.width, y: (from.y - box.y) / box.height });
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the field holds the keys, and Return copies.
    <div
      ref={self}
      id={`sq-any-${item.id}`}
      role="option"
      aria-selected={p.state !== undefined}
      aria-label={spokenLabel(item)}
      tabIndex={-1}
      className={asWords ? "sq-any-tile sq-any-words" : "sq-any-tile"}
      data-state={p.state}
      data-away={p.away || undefined}
      style={{
        left: tile.x,
        top: tile.y,
        width: tile.w,
        height: tile.h,
        ...(asWords || item.color === undefined ? {} : { background: `#${colorHex(item.color)}` }),
      }}
      // A click with no pointer just before it is a screen reader's press, which sends nothing else.
      onClick={(e) => {
        if (e.timeStamp - pointerAt.current >= PRESS_QUIET_MS) p.onPress(false);
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        pointerAt.current = e.timeStamp;
        if (e.button === 0) press.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={move}
      onPointerUp={(e) => {
        pointerAt.current = e.timeStamp;
        if (press.current) p.onPress(e.metaKey);
        press.current = null;
      }}
      onPointerLeave={() => {
        press.current = null;
      }}
    >
      {asWords ? (
        <div className="sq-any-text">{words.render(tile.w, tile.h, false)}</div>
      ) : src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          decoding="async"
          onError={() => setFailed(src)}
          style={onTile(item)}
        />
      ) : null}
      {p.said ? <Copied /> : null}
    </div>
  );
}

function Copied(): ReactElement {
  return (
    <span className="sq-any-copied">
      <Icon icon={Check} size={14} />
      Copied
    </span>
  );
}

/** One item over the whole panel, its picture as large as fits. */
function Large(p: {
  item: Item;
  near: string | undefined;
  src: string | undefined;
  said: boolean;
}): ReactElement {
  const words = p.src || p.near ? null : cardText(p.item);
  const note = p.item.kind === "note" ? cardText(p.item) : words;
  const address =
    note?.kind === "link" && note.url ? <Address parts={addressParts(note.url)} /> : null;
  return (
    <div className="sq-any-large">
      {note ? (
        <div
          className="sq-any-page"
          data-kind={note.kind}
          data-large={(note.kind === "note" && standsLarge(note.title, note.text)) || undefined}
        >
          {note.kind === "note" ? (
            <>
              {note.title ? <h2>{note.title}</h2> : null}
              <p>{note.text}</p>
            </>
          ) : note.kind === "link" ? (
            <>
              <h2>{note.title || address}</h2>
              <p>{(note.title && address) || note.foot}</p>
            </>
          ) : (
            <>
              <h2>{note.name}</h2>
              <p>{note.meta}</p>
            </>
          )}
        </div>
      ) : (
        <div
          className="sq-any-picture"
          style={{ ...fitted(p.item), background: tileOf(p.item.color) }}
        >
          {p.near ? <img src={p.near} alt="" draggable={false} style={onTile(p.item)} /> : null}
          {p.src ? (
            <img
              key={p.src}
              src={p.src}
              alt={spokenLabel(p.item)}
              draggable={false}
              style={onTile(p.item)}
            />
          ) : null}
        </div>
      )}
      {p.said ? <Copied /> : null}
    </div>
  );
}

/** A logo has some room around it on its tile, as on its card, and lies in the middle. */
function onTile(item: Item): CSSProperties | undefined {
  const room = roomOn(item.color);
  return room && { ...room, objectPosition: "center" };
}

/** The size of the whole picture in the panel, so that its own corners are the rounded ones. */
function fitted({ width, height }: Item): { width: number; height: number } {
  const most = { w: PANEL.width - 2 * PAD, h: PANEL.height - FOOT - 2 * PAD };
  const [w, h] = width > 0 && height > 0 ? [width, height] : [4, 3];
  const by = Math.min(most.w / w, most.h / h);
  return { width: Math.round(w * by), height: Math.round(h * by) };
}

interface PanelLayout {
  tiles: readonly Tile[];
  names: readonly { name: string; y: number }[];
  height: number;
}

/** What was found, in even rows; or, before anything is typed, a row of each sort, by name. */
function layoutOf(shown: Shown, width: number): PanelLayout {
  if (width <= 0) return { tiles: [], names: [], height: 0 };
  const room = BODY - ABOVE - PAD;
  const aspects = (list: readonly Item[]) =>
    list.map((i) => (cardWordsOf(i, "small")?.always ? 4 / 3 : aspectOf(i.width, i.height)));
  if (shown.text !== "") {
    const rule = { width, rowHeight: ROW_HEIGHT, gap: GAP };
    const rows = inRoom(aspects(shown.items), rule, room, ROW_LEAST, ROW_MOST);
    return { ...rows, names: [] };
  }
  const names: { name: string; y: number }[] = [];
  const tiles: Tile[] = [];
  const sorts = Number(shown.items.length > 0) + Number(shown.opened.length > 0);
  const rowHeight = Math.min(ROW_MOST / 2, (room - (sorts - 1) * GAP) / sorts - NAME_HEIGHT);
  let y = 0;
  for (const [name, list, from] of [
    ["Recently saved", shown.items, 0],
    ["Recently opened", shown.opened, shown.items.length],
  ] as const) {
    if (list.length === 0) continue;
    names.push({ name, y });
    const rows = inRows(aspects(list), {
      width,
      rowHeight,
      gap: GAP,
      single: true,
      top: y + NAME_HEIGHT,
      from,
      rowsBefore: names.length - 1,
    });
    tiles.push(...rows.tiles);
    y = rows.height + GAP;
  }
  return { tiles, names, height: Math.max(0, y - GAP) };
}

/**
 * The library's lists, for the forms and for what changes. One for the page, which ends with the
 * panel. The host refuses the panel whatever it has no use for, the kept searches among it.
 */
function useLibrary(client: CoreClient): LibraryStore {
  const [store] = useState(
    () => new LibraryStore(client, { countInbox: false, keptSearches: false }),
  );
  useEffect(() => void store.start(), [store]);
  return store;
}

function usePanelSearch(
  client: CoreClient,
  host: AnyAppHost,
  store: LibraryStore,
  now: (() => Date) | undefined,
): PanelSearch {
  const [search] = useState(
    () =>
      new PanelSearch({
        client,
        ...(now ? { now } : {}),
        catalog: (): Catalog => {
          const { tags, collections } = store.getSnapshot();
          return {
            tags: tags.map((t) => ({ id: t.id, name: tagName(t) })),
            collections: collections.map((c) => ({ id: c.id, name: fullName(c) })),
            kinds: KINDS.map((k) => ({ id: k.id, name: k.label })),
          };
        },
        opened: async () => {
          const { info } = store.getSnapshot();
          if (!info) return [];
          const preference = perLibrary(PREFERENCES.recentOpened, info.id);
          return readPreference(preference, (await host.preferences())[preference.key]);
        },
      }),
  );
  useEffect(() => {
    search.start();
    return store.onItemsChanged(() => search.refresh());
  }, [search, store]);
  // What was opened last is kept by library, which is known a moment after the first question.
  const id = useSyncExternalStore(store.subscribe, () => store.getSnapshot().info?.id);
  useEffect(() => {
    if (id) search.refresh();
  }, [id, search]);
  return search;
}

function useWidth(): [number, (el: HTMLElement | null) => void] {
  const [width, setWidth] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    setWidth(el.clientWidth);
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return [width, ref];
}

const frames = (n: number, then: () => void): void => {
  requestAnimationFrame(() => (n > 1 ? frames(n - 1, then) : then()));
};

/**
 * The height the panel is drawn at, on its way to `wanted`. The glass is the host's and the foot is
 * the page's, and they change in different processes: the glass grows before the page fills it, and
 * shrinks after the page has left it, so the foot is never cut off.
 */
function useHeight(host: AnyAppHost, wanted: number): number {
  const [height, setHeight] = useState(PANEL.height);
  useLayoutEffect(() => {
    if (wanted === height) return;
    let live = true;
    if (wanted > height) {
      const grown = () => live && setHeight(wanted);
      host.setHeight(wanted).then(grown, grown);
      return () => {
        live = false;
      };
    }
    setHeight(wanted);
  }, [host, wanted, height]);
  useEffect(() => {
    let live = true;
    frames(2, () => live && height === wanted && void host.setHeight(height).catch(() => {}));
    return () => {
      live = false;
    };
  }, [host, height, wanted]);
  return height;
}
