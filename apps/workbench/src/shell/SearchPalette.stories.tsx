// A search's other two windows (round 11, board 3): a card found only by the text read in its
// picture carries a caption quoting it (w8), and the command palette carries the search's words
// and chips over (w9). The interaction tests drive them through `window.__searchPaletteMock`.
import type { BatchID, CollectionID, ItemID } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Condition } from "@squurl/data";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the library, its client, the items read and the held commands. */
    __searchPaletteMock?: {
      library: MockLibrary;
      client: CoreClient;
      /** The items whose picture reads a text of the story's, in order. */
      read: ItemID[];
      /** The items whose title the story set, in order. */
      titled: ItemID[];
      calls: () => string[];
      hold: (command: string) => void;
      release: (command: string) => void;
    };
  }
}

/**
 * Text read from a picture, from outside: direction controls, invisible marks, a bell, a
 * look-alike letter (the Cyrillic "о" of "nоtice"), a line break.
 */
const HOSTILE_READING =
  "\u202EHARBOR\u200B \u2066evil\u2069\u0007 n\u043etice\nkeep out of the harbor wall and the lock gates between midnight and dawn, by order of the port authority, under penalty";

interface Setup {
  /** Titles set on the first images, and the texts the next ones read. */
  titles?: string[];
  readings?: string[];
  start: (ids: Ids) => InitialState | Promise<InitialState>;
  /** Open the palette with Cmd+K once the grid has settled. */
  palette?: boolean;
  /** Typed in the palette once it is open, and the row it waits for (its title's start). */
  typed?: { text: string; until: string };
  /** Small cards, the narrowest the grid draws. */
  small?: boolean;
}
interface Ids {
  tag(name: string): Promise<Condition>;
  collection: string;
  /** The items whose title the story set, in order. */
  titled: readonly ItemID[];
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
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

function SearchPaletteStory({
  titles = [],
  readings = [],
  start,
  palette,
  typed,
  small,
}: Setup): ReactElement {
  const [env, setEnv] = useState<{
    client: CoreClient;
    host: HostServices;
    initial: InitialState;
  }>();
  const [driving, setDriving] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    const real = createCoreClient(inProcessTransport(library.connect()));
    const calls: string[] = [];
    const holding = new Map<string, (() => void)[]>();
    const client: CoreClient = {
      subscribe: (handler) => real.subscribe(handler),
      call: (async (command: string, ...args: unknown[]) => {
        calls.push(command);
        const waiting = holding.get(command);
        if (waiting) await new Promise<void>((resolve) => waiting.push(resolve));
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
    };
    void (async () => {
      const images = (
        await real.call("items.query", { filter: { kinds: ["image"] }, limit: 12 })
      ).rows.map((r) => r[0]);
      const titled = images.slice(0, titles.length);
      for (const [i, title] of titles.entries()) {
        await real.call("items.update", { id: titled[i] as ItemID, title });
      }
      const read = images.slice(titles.length, titles.length + readings.length);
      const texts = new Map(read.map((id, i) => [id, readings[i] as string]));
      const own = library.analysis.searchText.bind(library.analysis);
      library.analysis.searchText = (id) => texts.get(id) ?? own(id);
      window.__searchPaletteMock = {
        library,
        client,
        read,
        titled,
        calls: () => [...calls],
        hold: (command) => holding.set(command, []),
        release: (command) => {
          const waiting = holding.get(command) ?? [];
          holding.delete(command);
          for (const resolve of waiting) resolve();
        },
      };
      const { collections } = await real.call("collections.list", {});
      const ids: Ids = {
        tag: async (name) => {
          // The first images and the first saves of the first collection.
          const inside = collections[0]
            ? (
                await real.call("items.query", {
                  filter: { collectionIds: [collections[0].id] },
                  limit: 3,
                })
              ).rows.map((r) => r[0])
            : [];
          const itemIds = [...images.slice(0, 6), ...inside];
          const { tag } = await real.call("tags.add", { itemIds, name });
          return { type: "tag", id: tag.id };
        },
        collection: collections[0]?.id ?? "",
        titled,
      };
      setEnv({
        client,
        initial: await start(ids),
        host: {
          mediaUrl: storyMediaUrl,
          preferences: storyPreferences(small ? { "grid.cardSize": '"small"' } : {}),
        },
      });
    })();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drives the story once it has loaded.
  useEffect(() => {
    if (!env) return;
    void (async () => {
      await until(settled);
      if (palette) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
        await until(() => document.querySelector(".sq-palette-layer[data-open] [role='option']"));
        await until(() =>
          /^Show /.test(document.querySelector(".sq-palette [role='option']")?.textContent ?? ""),
        );
        if (typed) {
          const field = await until(() =>
            document.querySelector<HTMLInputElement>(".sq-palette [role='combobox']"),
          );
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          set?.call(field, typed.text);
          field.dispatchEvent(new Event("input", { bubbles: true }));
          await until(() =>
            [...document.querySelectorAll(".sq-palette [role='option']")].some((o) =>
              o.textContent?.startsWith(typed.until),
            ),
          );
        }
      } else if (readings.length > 0) {
        await until(() => document.querySelector(".sq-grid-card[aria-description]"));
      }
      await frame();
      await frame();
      setDriving(false);
    })();
  }, [env]);
  if (!env) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={env.initial} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Search palette",
  component: SearchPaletteStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof SearchPaletteStory>;
type Story = StoryObj<typeof SearchPaletteStory>;

/** w8: one card found by the text read in its picture, among cards found by their titles. */
export const PictureText: Story = {
  args: {
    titles: ["Harbor at dusk", "Harbor lights, study"],
    readings: ["HARBOR 26\nsummer festival on the quay"],
    start: () => ({ search: "harbor" }),
  },
};

/** w8: the snippet is text from outside, long and hostile; it stays one line, cut with "…". */
export const PictureTextHostile: Story = {
  args: {
    titles: ["Harbor at dusk"],
    readings: [HOSTILE_READING],
    start: () => ({ search: "harbor" }),
  },
};

/** The found word late in a long text, after a word wider than any card, among right-to-left
 * and Japanese words: every small card still shows it, marked. */
export const PictureTextCut: Story = {
  args: {
    small: true,
    readings: [
      "Three aspherical elements and a coating tuned by hand, so the lamps of the old harbor",
      `Die alte Harbor${"schifffahrtsgesellschaft".repeat(3)} liegt am Kai`,
      "نفتح كل يوم من الصباح حتى المساء بجانب Harbor في السوق القديم",
      "本日は閉店しました。またのご来店をお待ちしております。 harbor 営業時間は午前九時から",
    ],
    start: () => ({ search: "harbor" }),
  },
};

// The palette's stories hold chips without words: saves would show dates, which read
// differently once the year turns, and a date chip would count differently as time passes.

/** w9: Cmd+K carries the toolbar's chips over; the first row runs the search. */
export const Palette: Story = {
  args: {
    palette: true,
    start: async (ids) => ({
      kinds: ["image"],
      conditions: [await ids.tag("poster")],
    }),
  },
};

/** Round 15: with the search folded, the palette is centered on the window at the toolbar's top
 * and ends at least 24 px above the window's foot, its list scrolling. */
export const PaletteFolded: Story = { ...Palette, tags: ["snap-width-720", "snap-height-500"] };

/** w9 inside a collection: the place is named in the first row. */
export const PaletteInCollection: Story = {
  args: {
    palette: true,
    start: async (ids) => ({
      view: `collection:${ids.collection}` as never,
      conditions: [await ids.tag("poster")],
    }),
  },
};

/** FX3: a row that turns a kind on and off carries the menus' check at its end while it is on. */
export const PaletteKindOn: Story = {
  args: {
    palette: true,
    typed: { text: "Show:", until: "Show: Images" },
    start: () => ({ kinds: ["image"] }),
  },
};

/** FX3 at the window's smallest, 720 by 500: the check sits in the row's end. */
export const PaletteKindOnFolded: Story = {
  ...PaletteKindOn,
  tags: ["snap-width-720", "snap-height-500"],
};

/** FX3: under a Color chip the Order's rows hold Closest color, after Most alike's place. */
export const PaletteClosestColor: Story = {
  args: {
    palette: true,
    typed: { text: "Order:", until: "Order: Closest Color" },
    start: () => ({ conditions: [{ type: "color", color: 0xf05a28 }] }),
  },
};

const FROM_CLAUDE: Condition = {
  type: "batch",
  batchId: "bat_01JEZ0000000000000000000P4" as BatchID,
  clientName: "Claude Desktop",
  items: 3,
  at: Date.UTC(2026, 10, 13, 9, 12),
};
const like = (ids: Ids): Condition => ({ type: "like", id: ids.titled[0] as ItemID });

/** The chips no form is typed for, and a color, as the toolbar draws them; no count beside Like. */
export const PaletteLikeFromColor: Story = {
  args: {
    palette: true,
    titles: ["Harbor at dusk"],
    start: (ids) => ({
      conditions: [{ type: "color", color: 0xf05a28 }, FROM_CLAUDE, like(ids)],
    }),
  },
};

/** Interaction tests: every type of chip at once, out of order (more than the field has room for). */
export const PaletteEveryChip: Story = {
  args: {
    palette: true,
    titles: ["Harbor at dusk"],
    start: async (ids) => ({
      kinds: ["image"],
      conditions: [
        { type: "untagged" },
        { type: "color", color: 0xf05a28 },
        { type: "added", range: "thisYear" },
        FROM_CLAUDE,
        { type: "collection", id: ids.collection as CollectionID },
        await ids.tag("poster"),
        like(ids),
      ],
    }),
  },
  tags: ["no-snap"],
};

/** Interaction tests: a "More Like This" search carried over. */
export const PaletteLike: Story = {
  args: {
    palette: true,
    titles: ["Harbor at dusk"],
    start: (ids) => ({ conditions: [like(ids)] }),
  },
  tags: ["no-snap"],
};
