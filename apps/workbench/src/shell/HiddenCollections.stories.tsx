// Collections kept out of sight: the Hidden view with them on top, one of them open, and the menu and
// message that hide one, on a library in the middle of a project.
import type { CollectionID, ItemID } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import museum from "../../museum/library.json";
import { storyPreferences } from "./fakeHost.ts";
import { storyAgent } from "./storyAgent.ts";

declare global {
  interface Window {
    /** Test hooks: the library, an agent on it, and a collection's id by its name. */
    __hidden?: { library: MockLibrary; agent: CoreClient; id(name: string): CollectionID };
  }
}

const DAY = 86_400_000;
const LONG = "Lantern Festival identity, second round, with what the client sent back in March";
const COLLECTIONS: { name: string; parent?: string }[] = [
  { name: "Interiors" },
  { name: "Northlight" },
  { name: "Campaign", parent: "Northlight" },
  { name: "Posters" },
  { name: "Harbor Museum" },
  { name: "Floor plans", parent: "Harbor Museum" },
  { name: "Signs", parent: "Harbor Museum" },
  { name: LONG },
  { name: "Stairs", parent: "Interiors" },
  { name: "Not Started" },
  { name: "Type" },
];
const EMPTY = "Not Started";

interface Setup {
  /** The collections that are hidden, by name. */
  hide?: string[];
  /** What shows: a collection by its name, or a view. */
  view?: string;
  /** How many items are hidden themselves. */
  items?: number;
  /** The collection that takes new items. */
  to?: string;
}

const FILLED = COLLECTIONS.filter((c) => c.name !== EMPTY).map((c) => c.name);

function libraryOf(): MockLibrary {
  return new MockLibrary({
    agentAccess: true,
    library: {
      collections: COLLECTIONS,
      items: museum.items.slice(0, 160).map((picture, i) => ({
        ...picture,
        age: (i + 1) * (DAY / 4),
        // Some stand in Posters too, so that they stay in sight.
        collections:
          i < 16
            ? []
            : [FILLED[i % FILLED.length] ?? "Type", ...(i % 40 === 21 ? ["Posters"] : [])],
      })),
    },
  });
}

const FILES = new Map(museum.items.map((i) => [i.sourceUrl, i.file]));
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const file = FILES.get(item.sourceUrl ?? "");
  return file === undefined ? undefined : samplePicture(file, use, size);
};

function HiddenStory(setup: Setup): ReactElement {
  const [env] = useState(() => {
    const library = libraryOf();
    const id = (name: string) => {
      const found = [...library.tables.collection.values()].find((c) => c.name === name);
      if (!found) throw new Error(`no collection ${name}`);
      return found.id;
    };
    const client = createCoreClient(inProcessTransport(library.connect()));
    for (const name of setup.hide ?? []) void client.call("collections.hide", { id: id(name) });
    if (setup.to) void client.call("collections.saveHere", { id: id(setup.to) });
    const some = [...library.tables.item.keys()].slice(0, setup.items ?? 0);
    if (some.length > 0) void client.call("items.hide", { ids: some as ItemID[] });
    window.__hidden = { library, agent: storyAgent(library), id };
    const { view } = setup;
    const isView = view === "hidden" || view === "inbox" || view === undefined;
    return {
      client,
      host: { mediaUrl, preferences: storyPreferences({}) } satisfies HostServices,
      initial: (view ? { view: isView ? view : `collection:${id(view)}` } : {}) as InitialState,
    };
  });
  return <App client={env.client} host={env.host} initial={env.initial} />;
}

export default {
  title: "App/Hidden Collections",
  component: HiddenStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof HiddenStory>;
type Story = StoryObj<typeof HiddenStory>;

const FIVE = ["Northlight", "Harbor Museum", LONG, "Stairs", EMPTY];

/** One hidden collection, over two hidden items. */
export const One: Story = { args: { hide: ["Northlight"], view: "hidden", items: 9 } };
/** Five: with others inside, a long name, one from inside a collection in sight, and an empty one. */
export const Five: Story = { args: { hide: FIVE, view: "hidden", items: 9 } };
/** Nothing else is hidden. */
export const Alone: Story = {
  args: { hide: ["Northlight"], view: "hidden" },
  tags: ["no-snap"],
};
/** A hidden collection, open. */
export const Open: Story = { args: { hide: ["Northlight"], view: "Northlight" } };
/** The one inside it. */
export const Inside: Story = {
  args: { hide: ["Northlight"], view: "Campaign" },
  tags: ["no-snap"],
};
/** Hidden by itself, inside one in sight. */
export const InOneInSight: Story = {
  args: { hide: ["Stairs"], view: "Stairs" },
  tags: ["no-snap"],
};
/** New items go to a hidden one: the Inbox names it no more than the sidebar does. */
export const TheInbox: Story = {
  args: { hide: ["Northlight"], to: "Northlight", view: "inbox" },
  tags: ["no-snap"],
};
/** Nothing is hidden yet. */
export const Before: Story = { args: {}, tags: ["no-snap"] };
