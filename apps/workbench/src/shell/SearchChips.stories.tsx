// A search with conditions (round 11, board 3, A): chips in the search capsule, the typed forms,
// the list of an empty search and its recent searches.
import type { ItemID } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Condition, Search } from "@squurl/data";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library and its client. */
    __chipsMock?: { library: MockLibrary; client: CoreClient };
  }
}

interface Start {
  initial: InitialState;
  /** Recent searches kept for this library before the app starts. */
  recent?: Search[];
}
interface Setup {
  prepare: (client: CoreClient) => Promise<Start>;
  /** Steps on the page once it has settled: focus the field, open its list. */
  drive?: "focus" | "click";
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

/** A tag name from outside: direction marks, a line break and far too long. */
const HOSTILE =
  "\u202Ean-unusually-long-tag-name\u200B that goes on\nand on past any chip, \u2066right\u2069";

/** Ids for names, making the tag on the first items when it is missing. */
async function ids(client: CoreClient) {
  const items = (await client.call("items.query", { limit: 12 })).rows.map((r) => r[0]);
  const tag = async (name: string, on: ItemID[] = items.slice(0, 6)): Promise<Condition> => {
    const { tag } = await client.call("tags.add", { itemIds: on, name });
    return { type: "tag", id: tag.id };
  };
  const { collections } = await client.call("collections.list", {});
  const col = (i: number): Condition => ({
    type: "collection",
    id: (collections[i] ?? collections[0])?.id as never,
  });
  const info = await client.call("library.info", {});
  return { tag, col, collections, libraryId: info.id };
}

function ChipsStory({ prepare, drive }: Setup): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices; start: Start }>();
  const [driving, setDriving] = useState(!!drive);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    const client = createCoreClient(inProcessTransport(library.connect()));
    window.__chipsMock = { library, client };
    void (async () => {
      const start = await prepare(client);
      const { libraryId } = await ids(client);
      const key = `search.recent:${libraryId}`;
      const preferences = start.recent ? { [key]: JSON.stringify(start.recent) } : {};
      setEnv({
        client,
        start,
        host: { mediaUrl: storyMediaUrl, preferences: storyPreferences(preferences) },
      });
    })();
  }, []);
  useEffect(() => {
    if (!env || !drive) return;
    void (async () => {
      await until(settled);
      const field = await until(() =>
        document.querySelector<HTMLInputElement>("input[aria-label='Search this view']"),
      );
      field.focus();
      if (drive === "click")
        field.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      await frame();
      await frame();
      setDriving(false);
    })();
  }, [env, drive]);
  if (!env) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={env.start.initial} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Search chips",
  component: ChipsStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof ChipsStory>;
type Story = StoryObj<typeof ChipsStory>;

/** w1: a tag, a collection, a kind and a date range, with a word after them. */
export const Chips: Story = {
  args: {
    drive: "focus",
    prepare: async (client) => {
      const { tag, col } = await ids(client);
      return {
        initial: {
          search: "grid",
          kinds: ["image"],
          conditions: [await tag("poster"), col(1), { type: "added", range: "last30" }],
        },
      };
    },
  },
};

/** w3: long values stop at 170 px and the chips that do not fit go into "+2". */
export const LongAndMany: Story = {
  args: {
    prepare: async (client) => {
      const { tag, col } = await ids(client);
      return {
        initial: {
          search: "grid",
          kinds: ["video"],
          conditions: [
            await tag(HOSTILE),
            col(0),
            await tag("warm"),
            { type: "added", range: "thisYear" },
            { type: "untagged" },
          ],
        },
      };
    },
  },
};

/** w4: clicking into an empty search, with no recent search yet. */
export const EmptyFirstTime: Story = {
  args: { drive: "click", prepare: async () => ({ initial: {} }) },
};

/** w4: clicking into an empty search: its recent searches, newest first. */
export const EmptyWithRecent: Story = {
  args: {
    drive: "click",
    prepare: async (client) => {
      const { tag, col } = await ids(client);
      return {
        initial: {},
        recent: [
          { words: "grid", conditions: [await tag("poster")] },
          { words: "loop", conditions: [col(1)] },
          { words: "", conditions: [{ type: "untagged" }] },
        ],
      };
    },
  },
};

/** w5: typing `tag:` offers the tags that match, with their counts. */
export const TypingTag: Story = {
  args: {
    drive: "focus",
    prepare: async (client) => {
      const { tag } = await ids(client);
      await tag("poster");
      await tag(
        "post-war",
        (await client.call("items.query", { limit: 9 })).rows.slice(7).map((r) => r[0]),
      );
      await tag("portrait");
      return { initial: { kinds: ["image"], search: "tag:po" } };
    },
  },
};

/** w6: typing `added:` offers the date ranges. */
export const TypingAdded: Story = {
  args: { drive: "focus", prepare: async () => ({ initial: { search: "added: " } }) },
};

/** w7: a search that starts in a collection starts with its chip. */
export const InCollection: Story = {
  args: {
    drive: "focus",
    prepare: async (client) => {
      const { collections } = await ids(client);
      return { initial: { view: `collection:${collections[1]?.id}` as never, search: "grid" } };
    },
  },
};

/** The smallest width: three chips and a word in a 1024 px window. */
export const Narrow: Story = {
  tags: ["snap-width-1024"],
  args: {
    prepare: async (client) => {
      const { tag, col } = await ids(client);
      return {
        initial: {
          search: "grid",
          conditions: [await tag("poster"), col(1), { type: "added", range: "today" }],
        },
      };
    },
  },
};

/** A long, hostile tag name in the list a typed `tag:` opens. */
export const HostileInList: Story = {
  args: {
    drive: "focus",
    prepare: async (client) => {
      const { tag } = await ids(client);
      await tag(HOSTILE);
      return { initial: { search: "tag:an-un" } };
    },
  },
};

// Round 15: under the first fold point the search is a button; under the second, Add is its icon.
// Measured from the built toolbar (places 180, actions 156, gaps 12, the toolbar the window less
// 260): the search folds under a window of about 820, Add under about 660, below the minimum.
const nothing = async () => ({ initial: {} });
/** Two chips and words: a tag, a collection and "grid". */
const twoAndWords = async (client: CoreClient) => {
  const { tag, col } = await ids(client);
  return { initial: { search: "grid", conditions: [await tag("poster"), col(1)] } };
};

/** 720, the smallest window: the search button; Add keeps its word. */
export const Folded: Story = { tags: ["snap-width-720"], args: { prepare: nothing } };

/** 800: still folded. */
export const FoldedWider: Story = { tags: ["snap-width-800"], args: { prepare: nothing } };

/** 640, under Add's fold point (narrower than the Mac window goes): Add is its icon. */
export const FoldedAddIcon: Story = { tags: ["snap-width-640"], args: { prepare: nothing } };

/** Folded, holding two chips and words: pressed, with its count. */
export const FoldedHolding: Story = { tags: ["snap-width-720"], args: { prepare: twoAndWords } };

/** 832, just past the first fold point: the field again, at least 200 wide. */
export const HoldingAtTheFoldPoint: Story = {
  tags: ["snap-width-832"],
  args: { prepare: twoAndWords },
};

/** Opened across the toolbar, from its left edge to the actions capsule. */
export const FoldedOpened: Story = {
  tags: ["snap-width-720"],
  args: { drive: "focus", prepare: twoAndWords },
};

/** Opened across at 800. */
export const FoldedOpenedWider: Story = {
  tags: ["snap-width-800"],
  args: { drive: "focus", prepare: twoAndWords },
};
