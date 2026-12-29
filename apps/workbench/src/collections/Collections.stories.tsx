// The Collections mode in the app shell, on the in-browser mock core: the board's states, the
// pieces the board does not draw (each its own story, so it can be judged from a screenshot),
// and a playground for the interaction tests.
import type { CollectionID, HexColor, Item, ItemID } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { LIMITS, SHELF_ITEMS } from "@squurl/data";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, withFakeHost } from "../shell/fakeHost.ts";
import { leavable } from "../shell/leavable.ts";
import { storyAgent } from "../shell/storyAgent.ts";

declare global {
  interface Window {
    /** Test hooks: the mock library, a second client (an agent) and the story's own client. */
    __collectionsMock?: {
      library: MockLibrary;
      agent: CoreClient;
      client: CoreClient;
      /** Calls the page made, by command; `shelfReads` counts the shelves read. */
      calls(command: string): number;
      /** The first argument of the page's last call of a command (undefined before one). */
      lastArgs(command: string): unknown;
      shelfReads(): number;
      /** An agent asks to pair: the pairing panel comes up over the window. */
      ask(name: string): void;
      /**
       * While held, `collections.list` answers with the list as it was when it was held, so this
       * page falls behind what the core has (an event it missed). Release to read the core again.
       */
      holdList(): Promise<void>;
      releaseList(): void;
    };
  }
}

/** Colours, and a PDF's page (`storyMediaUrl`): screenshots never wait on decoding. */
const plainHost: HostServices = { mediaUrl: storyMediaUrl };

type Prepare = (client: CoreClient) => Promise<InitialState | undefined>;

interface Setup {
  items?: number;
  /** Where the shell starts; Collections unless a preparation says otherwise. */
  prepare?: Prepare;
  /** Steps to take in the page once it has settled (opening a menu, a field). */
  drive?: () => Promise<void>;
  /** "loading": collections.list never answers. */
  core?: "ok" | "loading";
  /**
   * Fail the nth `collections.addItems` call (1-based), with ids split into runs of `runSize`:
   * a partial failure without thousands of items.
   */
  failAdd?: { call: number; runSize: number };
  /** The Mac app's host commands as a recording stand-in (the card's menu's file rows). */
  mac?: boolean;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Waits, frame by frame, until `get` returns something; never on a fixed time. */
async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const v = get();
    if (v) return v;
    await frame();
  }
}

const settled = () =>
  !document.querySelector(".sq-shell [data-settling]:not([data-story-driving])") &&
  !document.querySelector(".sq-shell[data-settling]");

function key(target: Element, init: KeyboardEventInit): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
}

function menuItem(text: string): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>("[role^='menuitem']")].find(
      (el) => el.querySelector(".sq-menu-label")?.textContent?.trim() === text,
    ) ?? null
  );
}

const firstCard = () => document.querySelector<HTMLElement>(".sq-collection-link");

function CollectionsStory({
  items = 60,
  prepare,
  drive,
  core = "ok",
  failAdd,
  mac = false,
}: Setup): ReactElement {
  const [host] = useState(() =>
    mac || window.__useFakeHost ? withFakeHost(plainHost) : plainHost,
  );
  const [env] = useState(() => {
    const library = new MockLibrary({ items, seed: 3, agentAccess: true }); // the story agent writes
    const real = createCoreClient(inProcessTransport(library.connect()));
    let adds = 0;
    const counts = new Map<string, number>();
    const last = new Map<string, unknown>();
    let shelfReads = 0;
    let held: Promise<unknown> | null = null;
    const client: CoreClient = {
      subscribe: real.subscribe,
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
      call: ((command: string, ...args: unknown[]) => {
        counts.set(command, (counts.get(command) ?? 0) + 1);
        last.set(command, args[0]);
        if (held && command === "collections.list") return held;
        const q = args[0] as { filter?: { collectionIds?: string[] }; limit?: number } | undefined;
        // A shelf asks for its first items; what draws the sidebar's marks asks for a few.
        if (command === "items.query" && q?.filter?.collectionIds && q.limit === SHELF_ITEMS)
          shelfReads++;
        if (core === "loading" && command === "collections.list") return new Promise(() => {});
        if (failAdd && command === "collections.addItems" && ++adds === failAdd.call) {
          return Promise.reject(Object.assign(new Error("The library is busy"), { code: "BUSY" }));
        }
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
    };
    const agent = storyAgent(library);
    window.__collectionsMock = {
      library,
      agent,
      client: real,
      calls: (c) => counts.get(c) ?? 0,
      lastArgs: (c) => last.get(c),
      shelfReads: () => shelfReads,
      holdList: async () => {
        held = (real.call as (c: string) => Promise<unknown>)("collections.list");
        await held;
      },
      releaseList: () => {
        held = null;
      },
      ask: (name) => {
        library.connect({ kind: "agent", name, state: "pending" });
        // A paired agent connecting is the hint that makes the app read the list again.
        library.connect({ kind: "agent", name: "Story agent" }).close();
      },
    };
    return { client: leavable(client) };
  });
  const [initial, setInitial] = useState<InitialState | null>(
    prepare ? null : { mode: "collections" },
  );
  const [driving, setDriving] = useState(!!drive);
  const [unsettled, setUnsettled] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (!failAdd) return;
    const original = LIMITS.ids;
    (LIMITS as { ids: number }).ids = failAdd.runSize;
    return () => {
      (LIMITS as { ids: number }).ids = original;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (prepare) void prepare(env.client).then((i) => setInitial(i ?? { mode: "collections" }));
  }, []);
  useEffect(() => {
    if (!initial || !drive) return;
    void (async () => {
      await until(settled);
      await drive();
      await frame();
      setDriving(false);
    })();
  }, [initial, drive]);

  // It never settles, and says so once the rest of the window stands: the sidebar's Rediscover comes
  // with a count of its own, before or after a screenshot that did not wait for it.
  useEffect(() => {
    if (core !== "loading") return;
    void until(() => document.querySelector('.sq-shell-rail a[href="#rediscover"]')).then(() =>
      setUnsettled(true),
    );
  }, [core]);

  if (!initial) return <div data-settling="" />;
  const app = <App client={env.client} host={host} initial={initial} />;
  return (
    <div style={{ display: "contents" }} {...(unsettled ? { "data-never-settles": "" } : {})}>
      {app}
      {/* Keeps the screenshot waiting until the story's steps are done. */}
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

async function byName(client: CoreClient, name: string): Promise<CollectionID> {
  const { collections } = await client.call("collections.list");
  const c = collections.find((x) => x.name === name);
  if (!c) throw new Error(`no collection ${name}`);
  return c.id;
}

/** Two collections with a colour, as a person would set them. */
const withColors: Prepare = async (client) => {
  await client.call("collections.update", {
    id: await byName(client, "Posters"),
    color: "#e4422b" as HexColor,
  });
  await client.call("collections.update", {
    id: await byName(client, "Swiss"),
    color: "#2440c8" as HexColor,
  });
  return undefined;
};

export default {
  title: "App/Collections",
  component: CollectionsStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof CollectionsStory>;
type Story = StoryObj<typeof CollectionsStory>;

/** The Collections mode: covers, names and counts, in the person's own order. */
export const Board: Story = { args: { prepare: withColors } };

/** Everything a shelf can hold besides a dozen pictures. */
const oddShelves: Prepare = async (client) => {
  const { collections } = await client.call("collections.list");
  for (const c of collections.filter((x) => !x.parentId))
    await client.call("collections.delete", { id: c.id });
  const ids = async (kinds?: Item["kind"][]) =>
    (await client.call("items.query", kinds ? { filter: { kinds } } : {})).rows.map((r) => r[0]);
  const make = async (name: string, itemIds: ItemID[], parentId?: CollectionID) => {
    const { collection } = await client.call("collections.create", {
      name,
      ...(parentId ? { parentId } : {}),
    });
    for (let i = 0; i < itemIds.length; i += 500)
      await client.call("collections.addItems", {
        id: collection.id,
        itemIds: itemIds.slice(i, i + 500),
      });
    return collection.id;
  };
  const pictures = await ids(["image", "gif"]);
  await make("One picture", pictures.slice(0, 1));
  await make("Reading for later", (await ids(["note", "url", "file"])).slice(0, 9));
  const long = await make(
    "Everything pinned up for the spring poster: woodblock reds, split fountains, hand lettering, and the printer’s own notes on paper, ink and the order the colors go down in",
    pictures.slice(1, 8),
  );
  await make("Paper samples from the second printer", pictures.slice(3, 7), long);
  await make("Album covers", []);
  await make("Everything", await ids());
  return undefined;
};
/** One picture; words alone; a very long name with one inside it; then, below, none and all. */
export const OddShelves: Story = { args: { items: 400, prepare: oddShelves } };
/** The same page scrolled to its end: nothing in one, and more in the last than a shelf holds. */
export const OddShelvesEnd: Story = {
  args: {
    items: 400,
    prepare: oddShelves,
    drive: async () => {
      const page = await until(() => document.querySelector<HTMLElement>(".sq-collections"));
      page.scrollTop = page.scrollHeight;
      await until(() => document.querySelector(".sq-shelf-empty"));
      const last = await until(
        () => [...document.querySelectorAll<HTMLElement>(".sq-shelf-strip")].at(-1) ?? null,
      );
      last.scrollLeft = last.scrollWidth;
      await until(() => document.querySelector(".sq-shelf-more"));
      await until(settled);
    },
  },
};

/** Three collections: the shelves stand taller, and fill what they can of the window. */
export const Few: Story = {
  args: {
    prepare: async (client) => {
      for (const name of ["Interiors", "Swiss", "Color studies"])
        await client.call("collections.delete", { id: await byName(client, name) });
      return undefined;
    },
  },
};

/** Every collection is empty: the first has a whole shelf, the others one low row. */
export const AllEmpty: Story = {
  args: {
    prepare: async (client) => {
      const { collections } = await client.call("collections.list");
      for (const c of collections.filter((x) => !x.parentId))
        await client.call("collections.delete", { id: c.id });
      for (const name of ["Album covers", "Shop signs", "Paper"])
        await client.call("collections.create", { name });
      return undefined;
    },
  },
};

/** A library with no collections yet. */
export const Empty: Story = {
  args: {
    prepare: async (client) => {
      const { collections } = await client.call("collections.list");
      for (const c of collections.filter((x) => !x.parentId)) {
        await client.call("collections.delete", { id: c.id });
      }
      return undefined;
    },
  },
};

/** The list of collections has not arrived. */
export const Loading: Story = { args: { core: "loading" } };

/** New collection (toolbar, Cmd+N): a card at the end with its name field. */
export const NewCollection: Story = {
  args: {
    drive: async () => {
      key(document.body, { key: "n", metaKey: true });
      await until(() => document.querySelector(".sq-collection[data-new] input"));
    },
  },
};

/** Rename in place (F2, a double-click on the name, or the card's menu). */
export const Rename: Story = {
  args: {
    drive: async () => {
      const card = await until(firstCard);
      card.focus();
      key(card, { key: "F2" });
      await until(() => document.querySelector(".sq-collection-field"));
    },
  },
};

/** A card's menu (its actions button on hover or focus, right-click, or Shift+F10). */
export const CardMenu: Story = {
  args: {
    prepare: withColors,
    drive: async () => {
      const card = await until(firstCard);
      card.focus();
      key(card, { key: "F10", shiftKey: true });
      await until(() => menuItem("Rename"));
    },
  },
};

/** Choosing a colour: the search-by-colour swatches. */
export const Color: Story = {
  args: {
    prepare: withColors,
    drive: async () => {
      const card = await until(() =>
        document.querySelector<HTMLElement>(".sq-collection-link[aria-label^='Posters']"),
      );
      card.focus();
      key(card, { key: "F10", shiftKey: true });
      (await until(() => menuItem("Color…"))).click();
      await until(() => document.querySelector(".sq-collections-swatches"));
    },
  },
};

/** An open collection: its saves in the grid, two selected, with Remove in the selection bar. */
export const Opened: Story = {
  args: {
    prepare: async (client) => ({
      view: `collection:${await byName(client, "Interiors")}`,
      select: 2,
    }),
  },
};

/** A new collection holding the first `n` items, opened. */
const openedNew =
  (name: string, n: number, inside?: string): Prepare =>
  async (client) => {
    const { collection } = await client.call("collections.create", {
      name,
      ...(inside ? { parentId: await byName(client, inside) } : {}),
    });
    const { rows } = await client.call("items.query", { limit: Math.max(1, n) });
    const itemIds = rows.slice(0, n).map((r) => r[0]);
    if (n > 0) await client.call("collections.addItems", { id: collection.id, itemIds });
    return { view: `collection:${collection.id}` };
  };

/** A collection that holds others: they stand beside its count. */
export const OpenedParent: Story = {
  args: {
    prepare: async (client) => ({ view: `collection:${await byName(client, "Typography")}` }),
  },
};

/** More collections inside than a glance can take: twelve, and one button for the rest. */
export const OpenedManyInside: Story = {
  args: {
    prepare: async (client) => {
      const parentId = await byName(client, "Interiors");
      const { rows } = await client.call("items.query", { limit: 6 });
      for (let i = 1; i <= 17; i++) {
        const { collection } = await client.call("collections.create", {
          name: ["Chairs", "Lamps", "Rooms with a view", "Doors"][i % 4] + (i > 3 ? ` ${i}` : ""),
          parentId,
        });
        await client.call("collections.addItems", {
          id: collection.id,
          itemIds: rows.slice(i % 6).map((r) => r[0]),
        });
      }
      return { view: `collection:${parentId}` };
    },
  },
};

/** A long name inside another collection: three lines at most, and the cards move down. */
export const OpenedLongName: Story = {
  args: {
    prepare: openedNew(
      "Everything pinned up for the spring poster: woodblock reds, split fountains, hand lettering, and the printer’s own notes on paper",
      6,
      "Posters",
    ),
  },
};

/** Nothing in it yet. */
export const OpenedEmpty: Story = { args: { prepare: openedNew("Album covers", 0) } };

/** Right-clicks the first selected card and waits for the card's menu. */
async function openCardMenu(): Promise<void> {
  const card = await until(() =>
    document.querySelector<HTMLElement>(".sq-grid [role='option'][aria-selected='true']"),
  );
  // The menu reads the card's record when it opens: wait until the grid has it.
  const idx = Number(card.dataset.idx);
  await until(() => window.__squurlShell?.grid?.controller.record(idx));
  const r = card.getBoundingClientRect();
  card.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: r.left + r.width / 2,
      clientY: r.top + 24,
    }),
  );
  await until(() => menuItem("Move to Trash"));
}

/** The first `n` items of some kinds selected in All. */
const firstOf =
  (kinds: Item["kind"][], n = 1): Prepare =>
  async () => ({ mode: "library", view: "all", kinds, select: n });

/** The card's menu on a selected save, in an open collection, with Add to collection open. */
export const ItemMenu: Story = {
  args: {
    mac: true,
    prepare: async (client) => ({
      view: `collection:${await byName(client, "Interiors")}`,
      select: 1,
    }),
    drive: async () => {
      await openCardMenu();
      (await until(() => menuItem("Add to Collection"))).click();
      await until(() => menuItem("New Collection…"));
    },
  },
};

/** The card's menu on one picture (R17-3 A). */
export const ItemMenuPicture: Story = {
  args: { mac: true, prepare: firstOf(["image"]), drive: openCardMenu },
};

/** The same menu over a library where more than 500 can be selected. */
export const ItemMenuMany: Story = {
  args: { mac: true, items: 1200, prepare: firstOf(["image"]), drive: openCardMenu },
  tags: ["no-snap"],
};

/** The card's menu on one video: its own app's name. */
export const ItemMenuVideo: Story = {
  args: {
    mac: true,
    prepare: firstOf(["video"]),
    drive: async () => {
      if (window.__hostMock) window.__hostMock.appName = "QuickTime Player";
      await openCardMenu();
      await until(() => menuItem("Open in QuickTime Player"));
    },
  },
};

/** The card's menu on one link: its address rows, no file rows. */
export const ItemMenuLink: Story = {
  args: {
    mac: true,
    prepare: firstOf(["url"]),
    drive: async () => {
      await openCardMenu();
      await until(() => menuItem("Copy Link Address"));
    },
  },
};

/** The card's menu with three selected: the label, and the rows for several. */
export const ItemMenuThree: Story = {
  args: {
    mac: true,
    prepare: firstOf(["image"], 3),
    drive: async () => {
      await openCardMenu();
      await until(() => menuItem("Show in Finder"));
    },
  },
};

/** The card's menu in Hidden: Unhide. */
export const ItemMenuHidden: Story = {
  args: {
    mac: true,
    prepare: async (client) => {
      const { rows } = await client.call("items.query", { limit: 4 });
      await client.call("items.hide", { ids: rows.map((r) => r[0]) });
      return { mode: "library", view: "hidden", select: 1 };
    },
    drive: async () => {
      await openCardMenu();
      await until(() => menuItem("Unhide"));
    },
  },
};

/** A collection's menu with Move into open. */
export const MoveInto: Story = {
  args: {
    prepare: withColors,
    drive: async () => {
      const card = await until(() =>
        document.querySelector<HTMLElement>(".sq-collection-link[aria-label^='Swiss']"),
      );
      card.focus();
      key(card, { key: "F10", shiftKey: true });
      // As the pointer would: it rests on the row, so the submenu opens with no row highlighted
      // (a bare `.click()` has detail 0, reads as a keyboard opening and highlights the first).
      const row = await until(() => menuItem("Move Into"));
      const r = row.getBoundingClientRect();
      const at = { bubbles: true, clientX: r.left + 24, clientY: r.top + 8, pointerType: "mouse" };
      for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter"]) {
        row.dispatchEvent(new PointerEvent(type, at));
      }
      for (const type of ["pointermove", "mousemove"])
        row.dispatchEvent(new PointerEvent(type, at));
      await until(() => menuItem("Top Level"));
    },
  },
};

/** New collection for the selection: the dialog. */
export const NewCollectionDialog: Story = {
  args: {
    prepare: async () => ({ view: "all", select: 3 }),
    drive: async () => {
      const add = await until(() =>
        [...document.querySelectorAll<HTMLElement>(".sq-shell-selection button")].find(
          (b) => b.textContent === "Add to Collection",
        ),
      );
      add.click();
      (await until(() => menuItem("New Collection…"))).click();
      await until(() => document.querySelector("[role='dialog'] input"));
    },
  },
};

/** For the interaction tests: a live library opening in Library mode. */
export const Playground: Story = {
  args: { items: 40, prepare: async () => ({ view: "all" }) },
  tags: ["no-snap"],
};

/** For the interaction tests: adding fails on the second run of ids (runs of 3). */
export const PartialFailure: Story = {
  args: {
    items: 40,
    prepare: async () => ({ view: "all" }),
    failAdd: { call: 2, runSize: 3 },
  },
  tags: ["no-snap"],
};

/**
 * Ten years of folders brought in: deeper ones stand beside those they lie in, called by their way
 * there. `rounds` of them, in one collection.
 */
const deepNames =
  (rounds: number): Prepare =>
  async (client) => {
    const { rows } = await client.call("items.query", { filter: {}, limit: 12 });
    const make = async (name: string, parentId?: CollectionID) => {
      const { collection } = await client.call("collections.create", {
        name,
        ...(parentId ? { parentId } : {}),
      });
      const from = name.length % 6;
      const itemIds = rows.slice(from, from + 5).map((r) => r[0]);
      await client.call("collections.addItems", { id: collection.id, itemIds });
      return collection.id;
    };
    const harbor = await make("Harbor");
    const parts = ["Logos", "Posters", "Signs and wayfinding", "Photographs from the pier"];
    for (let n = 0; n < rounds; n++) {
      const [part, year] = [parts[Math.floor(n / 5) % 4] as string, 2014 + Math.floor(n / 20)];
      const round = `${part} / Round ${year}`;
      // No two folders have one way: the part's own is there once.
      const ways = [
        n < 20 ? part : `${round} / Sketches`,
        round,
        `${round} / Sent to the printer`,
        `${round} / Sent to the printer / Final`,
        `${round} / Leftovers`,
      ];
      await make(ways[n % 5] as string, harbor);
    }
    return undefined;
  };
export const DeepNames: Story = { args: { prepare: deepNames(10) } };
export const DeepNamesMany: Story = { args: { prepare: deepNames(300) }, tags: ["no-snap"] };

/** For the interaction tests: 300 more collections, each with saves, to measure cover loading. */
export const Many: Story = {
  args: {
    items: 60,
    prepare: async (client) => {
      const rows = (await client.call("items.query", { filter: {}, limit: 3 })).rows;
      const itemIds = rows.map((r) => r[0]);
      for (let i = 1; i <= 300; i++) {
        const name = `Many ${String(i).padStart(3, "0")}`;
        const { collection } = await client.call("collections.create", { name });
        await client.call("collections.addItems", { id: collection.id, itemIds });
      }
      return undefined;
    },
  },
  tags: ["no-snap"],
};

/** For measuring: 50,000 items and 200 collections, the first of 5,000 items. */
export const Large: Story = {
  args: {
    items: 50_000,
    prepare: async (client) => {
      const ids: ItemID[] = [];
      let cursor: string | null = null;
      do {
        const page: { rows: readonly (readonly [ItemID, ...unknown[]])[]; cursor: string | null } =
          await client.call("items.query", cursor ? { cursor } : { limit: 5000 });
        ids.push(...page.rows.map((r) => r[0]));
        cursor = page.cursor;
      } while (cursor && ids.length < 20_000);
      for (let i = 0; i < 200; i++) {
        const { collection } = await client.call("collections.create", { name: `Shelf ${i + 1}` });
        const most = i === 0 ? 5000 : 70;
        for (let at = i * 70; at < i * 70 + most; at += 500)
          await client.call("collections.addItems", {
            id: collection.id,
            itemIds: ids.slice(at, Math.min(at + 500, i * 70 + most)),
          });
      }
      return undefined;
    },
  },
  tags: ["no-snap"],
};
