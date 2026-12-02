// The library's views (board R11-2, as chosen): Unsorted, and the bins pinned to the rail's foot.
import type { CollectionID, ItemID, LayoutRow } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library and its client. */
    __viewsMock?: { library: MockLibrary; client: CoreClient };
  }
}

interface Setup {
  /** Steps on the core before the app mounts; what they return is the app's starting state. */
  prepare?: (client: CoreClient) => Promise<InitialState>;
  initial?: InitialState;
  /** Steps on the page once it has settled; the screenshot waits for them. */
  drive?: () => Promise<void>;
  /** Starting values for the preferences: `{ "library.order": '"most_viewed"' }`. */
  preferences?: Record<string, string>;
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

async function collectionNamed(client: CoreClient, name: string): Promise<CollectionID> {
  const { collections } = await client.call("collections.list", {});
  const found = collections.find((c) => c.name === name);
  if (!found) throw new Error(`no collection ${name}`);
  return found.id;
}

function ViewsStory({ prepare, initial, drive, preferences }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    const client = createCoreClient(inProcessTransport(library.connect()));
    window.__viewsMock = { library, client };
    const host: HostServices = {
      mediaUrl: () => undefined,
      preferences: storyPreferences(preferences),
    };
    return { client, host };
  });
  const [start, setStart] = useState<InitialState | null>(prepare ? null : (initial ?? {}));
  const [driving, setDriving] = useState(!!drive);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (prepare) void prepare(env.client).then(setStart);
  }, []);
  useEffect(() => {
    if (!start || !drive) return;
    void (async () => {
      await until(settled);
      await drive();
      await frame();
      setDriving(false);
    })();
  }, [start, drive]);

  if (!start) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={start} />
      {/* Keeps the screenshot waiting until the story's steps are done. */}
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Views",
  component: ViewsStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof ViewsStory>;
type Story = StoryObj<typeof ViewsStory>;

// Original names for the stand-in collections (the sample's six plus these make thirty).
const MORE = (
  "Packaging,Book covers,Signage,Wayfinding,Album art,Editorial,Logos,Ceramics,Textiles,Maps," +
  "Charts,Lettering,Gradients,Icons,Patterns,Facades,Furniture,Lighting,Gardens,Menus," +
  "Stamps,Tickets,Posters in the wild,Night photos"
).split(",");

/** Thirty collections: the list scrolls to its end and Hidden and Trash stay at the foot. */
export const RailScrolled: Story = {
  args: {
    prepare: async (client) => {
      for (const name of MORE) await client.call("collections.create", { name });
      return {};
    },
    drive: async () => {
      const list = await until(() =>
        document.querySelectorAll(".sq-shell-rail-list .sq-rail-row").length >= 34
          ? document.querySelector<HTMLElement>(".sq-shell-rail-list")
          : null,
      );
      list.scrollTop = list.scrollHeight;
    },
  },
};

/** Unsorted open: the line under the toolbar and the items in no collection. */
export const UnsortedOpen: Story = { args: { initial: { view: "unsorted" } } };

/** Unsorted when every save is in a collection. */
export const UnsortedEmpty: Story = {
  args: {
    prepare: async (client) => {
      const { rows } = await client.call("items.query", {
        filter: { scope: "unsorted" },
        sort: "newest",
      });
      const itemIds = rows.map((r: LayoutRow) => r[0] as ItemID);
      await client.call("collections.addItems", {
        id: await collectionNamed(client, "Posters"),
        itemIds,
      });
      return { view: "unsorted" };
    },
  },
};

/** The View menu open, with Videos and GIFs ticked. */
export const ViewMenu: Story = {
  args: {
    initial: { kinds: ["video", "gif"] },
    drive: async () => {
      document.querySelector<HTMLElement>("button[aria-label='View']")?.click();
      await until(() => document.querySelector("[role='menuitemcheckbox']"));
    },
  },
};

/** Two kinds as one chip, with words typed beside it: the search holds both. */
export const KindChipAndWords: Story = {
  args: { initial: { kinds: ["video", "gif"], search: "dusk" } },
};

/** No item of the chosen kind in a collection: both ways out. */
export const EmptyInCollection: Story = {
  args: {
    prepare: async (client) => ({
      view: `collection:${await collectionNamed(client, "Swiss")}`,
      kinds: ["video"],
    }),
  },
};

/** No item of the chosen kind in the whole library: no other place to look. */
export const EmptyInAll: Story = { args: { initial: { kinds: ["file"] } } };

/** A tag view, three kinds and nothing: the tag before the chip, and "in the library". */
export const EmptyInTag: Story = {
  args: {
    prepare: async (client) => {
      const { tags } = await client.call("tags.list", {});
      const serif = tags.find((t) => t.name === "serif");
      if (!serif) throw new Error("no tag serif");
      return { view: `tag:${serif.id}`, kinds: ["video", "gif", "url"] };
    },
  },
};

/** Words and a kind with no result: the built no-results state, with Show all kinds beside. */
export const NoResultsWithKinds: Story = {
  args: { initial: { kinds: ["video"], search: "zzzz" } },
};

/** Ordered by most viewed: a hovered card says how often it was viewed (its hover state, shown). */
export const MostViewedHover: Story = {
  args: {
    preferences: { "library.order": '"most_viewed"' },
    drive: async () => {
      const card = await until(() =>
        document.querySelector<HTMLElement>(".sq-shell-grid [role='option'][data-idx='0']"),
      );
      await until(() => card.querySelector(".sq-grid-caption"));
      card.dataset.preview = "hover";
    },
  },
};
