// The app's own parts, drawn while the page is built (worker.mjs) and handed over as HTML: the
// search and its colors, the Inspector, Sort's bar, an open board, the pairing request and what an
// agent did. The page adds no words and no shapes to them; client/home.css only gives them a place.
import type { BoardID, Item } from "@squurl/api/types";
import {
  BoardPage,
  BoardSession,
  boardDrawing,
  CollectionPicturesContext,
  ColorPopover,
  Inspector,
  type InspectorProps,
  itemLabel,
  type MediaOf,
  ROW_ASKS,
  SearchCapsule,
  SortPage,
  type SortPageProps,
  smallPart,
  startPlaces,
  usePictureCaptions,
} from "@squurl/app/parts";
import { type Condition, ItemRecords } from "@squurl/data";
import { ActivityPage, PairingPanel, ToastProvider, TooltipProvider } from "@squurl/ui";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { SIZE } from "./dom.ts";
import { type Facts, fileOf, hex, NOW, readFacts, type Sorted } from "./facts.ts";

// The build loads no module once this one has run (worker.ts), so what the app would fetch as it is
// first shown is fetched here.
await smallPart.load();

/** What stands around a part in the app, by whose rules it is drawn; on the page it has no box. */
const TOOLBAR = [
  'class="up sq-shell" data-by-pointer',
  'class="up sq-shell-toolbar-wrap"',
  'class="up sq-toolbar sq-shell-toolbar"',
];
const CARD = [
  'class="up sq-shell"',
  'class="up sq-shell-grid-area"',
  'class="up sq-grid sq-shell-grid"',
  'class="up sq-grid-layer"',
  'class="up sq-grid-card"',
];
const VIEW = ['class="up sq-shell" data-by-pointer', 'class="up sq-morph" data-open data-idle'];
const SORT = ['class="up sq-shell" data-by-pointer data-sort="save"', 'class="up sq-sort"'];

/** The part in what stands around it. The app shows its pictures at once; on the page most lie far
 * down, and are fetched as they come near. */
const within = (around: readonly string[], el: HTMLElement): string => {
  for (const img of el.querySelectorAll("img")) {
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
  }
  return `<div class="part">${around.map((a) => `<div ${a}>`).join("")}${el.outerHTML}${"</div>".repeat(around.length + 1)}`;
};

/** How near the board is seen, and the room for the controls above it. */
const ZOOM = 0.8;
const TOP = 68;

const nothing = () => {};
const never = () => new Promise<never>(nothing);
const mediaOf: MediaOf = (item, use) =>
  `/samples/${use === "mark" ? "small" : "grid"}/${fileOf(item)}.webp`;

/** Draws `what` until `sel` is there and whole, and gives the drawing. */
async function draw(what: ReactElement, sel: string, whole = "img"): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  let failure: unknown;
  createRoot(host, {
    onUncaughtError: (error) => {
      failure = error;
    },
  }).render(
    <TooltipProvider>
      <ToastProvider>{what}</ToastProvider>
    </TooltipProvider>,
  );
  for (let i = 0; i < 400; i++) {
    await new Promise((r) => setTimeout(r, 5));
    if (failure) throw failure;
    const el = document.querySelector<HTMLElement>(sel);
    // Nothing is fetched here: each picture counts as loaded.
    for (const img of el?.querySelectorAll("img") ?? []) img.dispatchEvent(new Event("load"));
    if (el && (whole === "" || el.querySelector(whole)) && !el.querySelector("[data-settling]"))
      return settle(el);
  }
  throw new Error(`the app drew no ${sel}: ${document.body.innerHTML.slice(0, 400)}`);
}

/** A copy without what only a running app needs: ids, and what points at them. */
function settle(drawn: HTMLElement): HTMLElement {
  const el = drawn.cloneNode(true) as HTMLElement;
  for (const e of [el, ...el.querySelectorAll<HTMLElement>("*")]) {
    for (const { name } of [...e.attributes])
      if (
        name === "id" ||
        name === "data-node-id" ||
        name === "data-setting" ||
        name.startsWith("data-base-ui-") ||
        /^aria-(controls|describedby|labelledby|activedescendant|owns)$/.test(name)
      )
        e.removeAttribute(name);
    // What React sets as a value is no attribute, and only attributes are written.
    const { value } = e as unknown as { value?: string };
    if (e.localName === "input") e.setAttribute("value", value ?? "");
    if (e.localName === "textarea") e.textContent = value ?? "";
  }
  return el;
}

function search(f: Facts, words: string, chips: Condition[]): ReactElement {
  const { followed } = f;
  return (
    <SearchCapsule
      search={words}
      onSearch={nothing}
      searchRef={null}
      kinds={[]}
      onKinds={nothing}
      onClearKinds={nothing}
      tag={null}
      onClearTag={nothing}
      chips={chips}
      onChips={nothing}
      place="the library"
      scope={null}
      onClearScope={nothing}
      recent={[]}
      onRemember={nothing}
      onForget={nothing}
      onForgetAll={nothing}
      onRestore={nothing}
      dismissed={null}
      onDismissed={nothing}
      onClearAll={nothing}
      recentColors={[]}
      catalog={{ tags: [], collections: [], kinds: [] }}
      clock={{ now: new Date(NOW), timeZone: "UTC", locale: "en-US" }}
      like={{
        title: itemLabel(followed),
        src: mediaOf(followed, "mark"),
        color: hex(followed.color ?? 0),
      }}
    />
  );
}

function Caption({ f }: { f: Facts }): ReactElement | null {
  const { noteOf, onVisibleIds } = usePictureCaptions(f.core, f.word, null);
  onVisibleIds([f.readIn.id]);
  const note = noteOf(f.readIn.id);
  // The grid's own frame for a card's note (MasonryGrid).
  return (
    note && (
      <span className="sq-glass sq-card-source" data-material="chip">
        {note.content}
      </span>
    )
  );
}

function sort(f: Facts, { core, store, state }: Sorted): ReactElement {
  return (
    <CollectionPicturesContext.Provider
      value={{ pictures: store.pictures, searches: null, mediaOf }}
    >
      <SortPage
        // Only a press asks the session for anything.
        session={{} as SortPageProps["session"]}
        view={{ ...state, offer: state.current?.offer ?? null, last: null, field: null }}
        client={core}
        collections={f.collections}
        mediaOf={mediaOf}
        onRediscover={nothing}
        right={0}
      />
    </CollectionPicturesContext.Provider>
  );
}

/** A board as it is open; `chosen` has its last picture chosen, with the bar that brings. */
async function board(f: Facts, id: BoardID, chosen: boolean): Promise<HTMLElement> {
  const records = new ItemRecords(f.core);
  const session = await BoardSession.open(id, {
    client: f.core,
    records,
    done: nothing,
    refused: nothing,
    left: nothing,
    parted: nothing,
    shaped: nothing,
    agentName: () => undefined,
  });
  await records.want(session.engine.doc.items.keys());
  const drawing = boardDrawing({ records, mediaOf, size: () => "small", isMissing: () => false });
  const last = [...session.engine.doc.nodes.values()].sort((a, b) => a.z - b.z).at(-1);
  if (last && chosen) session.engine.select([last.id]);
  // In the middle of the panel, which the page keeps it in at every width.
  const wide = Math.max(...[...session.engine.doc.nodes.values()].map((n) => n.x + n.w));
  const left = Math.round((SIZE.width - wide * ZOOM) / 2);
  const page = await draw(
    <BoardPage
      open={{ session, origin: null, naming: false, leaving: false }}
      drawing={drawing}
      covered={false}
      onClose={nothing}
      onLeft={nothing}
      onRename={nothing}
      create={async () => false}
      onNamed={nothing}
      onTrash={nothing}
      onRestoreItems={nothing}
      onChosen={nothing}
      onOpenItem={nothing}
      library={{
        client: f.core,
        store: null,
        libraryId: undefined,
        keepRecents: false,
        tags: [],
        collections: [],
        searches: [],
        posts: false,
        mediaOf,
        files: {
          missing: new Set(),
          isMissing: () => false,
          refused: nothing,
          files: () => null,
          own: null,
        },
      }}
      panel={{ current: null }}
      onTidy={async () => []}
      tidyKey={{ current: null }}
      onAdd={async () => []}
      intake={{ current: null }}
      toast={nothing}
      view={{ current: null }}
      lookAgain={() => ({ zoom: ZOOM, x: left, y: TOP })}
      onLeftAt={nothing}
    />,
    ".sq-board-page",
    chosen ? ".sq-board-count" : ".sq-take",
  );
  // The library that opens beside it is there, shut: nobody sees it here.
  page.querySelector(".sq-board-library")?.remove();
  document.body.replaceChildren();
  return page;
}

/** What lies on the board whose pictures say what they are for; each the page goes to has its number. */
async function said(f: Facts): Promise<string> {
  const world = (await board(f, f.said, false)).querySelector<HTMLElement>(".sq-board__world");
  if (!world) throw new Error("the board drew nothing that lies on it");
  // The page moves it, and says how near it is seen.
  world.style.removeProperty("transform");
  for (const [i, { item }] of f.heard.entries())
    world
      .querySelector(`img[src$="/${fileOf(item)}.webp"]`)
      ?.closest(".sq-node")
      ?.setAttribute("data-heard", String(i));
  return within(['class="up sq-board"'], world);
}

/** Settings › Activity, of which the page shows the list. */
const activity = (sessions: Facts["before"]): ReactElement => (
  <ActivityPage
    sessions={sessions}
    undoing={new Set()}
    onUndo={nothing}
    apps={[]}
    filter={null}
    onFilter={nothing}
    now={NOW}
    timeZone="UTC"
    locale="en-US"
  />
);
/** What stands around the list there. */
const ACTIVITY = ['class="up sq-activity"'];

const pictureOf = (item: Item) => ({
  file: fileOf(item),
  color: hex(item.color ?? 0),
  ratio: item.height / item.width,
});
export type Picture = ReturnType<typeof pictureOf>;
export type Parts = Awaited<ReturnType<typeof renderParts>>;

/**
 * The page ends as the app begins: the library's first pictures, coming up from the foot in the
 * columns and at the steps the app gives them. The page shows the first of these columns that fit.
 */
function rise(all: readonly Item[]): { step: number; pictures: Picture[] }[] {
  const columns = 5;
  const rows = all.slice(0, 13).map((i) => [i.id, i.width, i.height, null] as const);
  const places = startPlaces(
    rows,
    { columns, gap: 16, width: SIZE.width, plain: { height: 0 } },
    { width: SIZE.width, height: 360 },
    () => true,
  );
  return Array.from({ length: columns }, (_, column) => {
    const inside = places.flatMap((p, i) => (p?.column === column ? [{ y: p.y, i }] : []));
    return {
      step: Math.min(...inside.map((p) => p.y)),
      pictures: inside.slice(0, 3).map((p) => pictureOf(all[p.i] as Item)),
    };
  });
}

/** Everything the page shows of the app and its samples, as plain values. */
export async function renderParts() {
  const f = await readFacts();
  const drawn = async (what: ReactElement, sel: string, whole?: string) => {
    const el = await draw(what, sel, whole);
    document.body.replaceChildren();
    return el;
  };
  const capsule = async (words: string, chips: Condition[]) =>
    within(TOOLBAR, await drawn(search(f, words, chips), ".sq-shell-search", "svg"));

  const colors = await drawn(
    <ColorPopover
      current={f.start}
      recent={[f.start]}
      load={() => Promise.resolve(f.offered)}
      onChoose={nothing}
      onBack={nothing}
      onLeave={nothing}
    />,
    ".sq-shell-colors",
    "[aria-pressed='false']",
  );
  // It opens over the app as a dialog of its own; here it is a part of the page.
  colors.setAttribute("role", "group");
  colors.removeAttribute("tabindex");

  const inspector = await drawn(
    <Inspector
      item={f.followed}
      collections={f.collections}
      tags={f.store.getSnapshot().tags}
      onRename={never}
      onNote={never}
      edits={{} as InspectorProps["edits"]}
      saving={{} as InspectorProps["saving"]}
      search=""
      onShow={nothing}
      similar={{
        load: () => Promise.resolve(f.alike.slice(0, ROW_ASKS)),
        srcOf: (item) => mediaOf(item, "mark"),
        onOpen: nothing,
        onMore: nothing,
      }}
      shown
    />,
    ".sq-shell-inspector",
    ".sq-inspector-near",
  );
  // A field's words are no part of what is written of it.
  for (const title of inspector.querySelectorAll("textarea"))
    title.textContent = itemLabel(f.followed);

  const steps = [];
  for (const sorted of f.sort) {
    const page = await drawn(sort(f, sorted), ".sq-sort", ".sq-sort-offer img");
    const take = (sel: string) => within(SORT, page.querySelector(sel) as HTMLElement);
    steps.push({
      picture: pictureOf(sorted.state.current?.item as Item),
      left: take(".sq-sort-count"),
      bar: take(".sq-sort-bar"),
    });
  }

  const listed = (sessions: Facts["before"]) =>
    drawn(activity(sessions), ".sq-activity-panel", ".sq-activity-undo");
  const before = await listed(f.before);
  // What an agent changed, without what it only looked at.
  const session = await listed(
    f.before.slice(0, 1).map((s) => ({ ...s, changes: s.changes.filter((c) => !c.read) })),
  );
  const after = await listed(f.after);
  // The change as it reads once undone lies beside itself, unseen until it is.
  const undone = after.querySelector(".sq-activity-row") as HTMLElement;
  undone.setAttribute("hidden", "");
  before.querySelector(".sq-activity-row")?.after(undone.cloneNode(true));

  return {
    followed: pictureOf(f.followed),
    ratios: Object.fromEntries(f.all.map((i) => [fileOf(i), i.height / i.width])),
    rise: rise(f.all),
    search: {
      color: await capsule("", [{ type: "color", color: f.start }]),
      word: await capsule(f.word, []),
      like: await capsule("", [{ type: "like", id: f.followed.id }]),
    },
    colors: within([...TOOLBAR, 'class="up sq-shell-search"'], colors),
    readIn: pictureOf(f.readIn),
    caption: within(CARD, await drawn(<Caption f={f} />, ".sq-card-source", "svg")),
    inspector: within(VIEW, inspector),
    found: {
      start: hex(f.start),
      color: Object.fromEntries([...f.colors].map(([color, files]) => [hex(color), files])),
      word: f.found.map(fileOf),
      like: f.alike.map(fileOf),
    },
    steps,
    shelves: f.shelves,
    board: within([], await board(f, f.board, true)),
    said: {
      board: await said(f),
      // The middle of each picture, its caption with it.
      read: f.heard.map(({ item, node, ...reading }) => ({
        ...reading,
        ...pictureOf(item),
        name: itemLabel(item),
        maker: item.author,
        x: Math.round(node.x + node.w / 2),
        y: Math.round(node.y + node.h / 2) + 13,
      })),
    },
    pairing: within(
      [],
      await drawn(
        <PairingPanel
          open
          appName="Claude Desktop"
          path="/Applications/Claude.app/Contents/MacOS/Claude"
          level="read"
          onLevelChange={nothing}
          onAllow={nothing}
          onDecline={nothing}
          onDismiss={nothing}
        />,
        ".sq-pairing",
        ".sq-pairing-allow",
      ),
    ),
    activity: within(ACTIVITY, before),
    session: within(ACTIVITY, session),
  };
}
