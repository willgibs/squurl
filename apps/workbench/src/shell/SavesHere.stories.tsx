// New items go to one collection: its sign in the sidebar and in its head, the Inbox's line, and the
// menus that turn it on and off, on a library in the middle of a project.
import type { CollectionID } from "@squurl/api/types";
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
    __savesHere?: { library: MockLibrary; agent: CoreClient; id(name: string): CollectionID };
  }
}

const DAY = 86_400_000;
const LONG = "Lamps for the long corridor, first and second visit, with what came back";
const COLLECTIONS: { name: string; parent?: string }[] = [
  { name: "Interiors" },
  { name: "Stairs", parent: "Interiors" },
  { name: LONG, parent: "Interiors" },
  { name: "Trade Show" },
  { name: "Posters" },
  { name: "Type" },
];

interface Setup {
  /** The collection that takes new items. */
  to?: string;
  /** What shows: a collection by its name, or the Inbox. */
  view?: string;
  /** Items that are in no collection. */
  inbox?: number;
}

function libraryOf({ inbox = 24 }: Setup): MockLibrary {
  return new MockLibrary({
    agentAccess: true,
    library: {
      collections: COLLECTIONS,
      items: museum.items.slice(0, 120).map((picture, i) => ({
        ...picture,
        age: (i + 1) * (DAY / 4),
        collections: i < inbox ? [] : [COLLECTIONS[i % COLLECTIONS.length]?.name ?? "Type"],
      })),
    },
  });
}

const FILES = new Map(museum.items.map((i) => [i.sourceUrl, i.file]));
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const file = FILES.get(item.sourceUrl ?? "");
  return file === undefined ? undefined : samplePicture(file, use, size);
};

function SavesHereStory(setup: Setup): ReactElement {
  const [env] = useState(() => {
    const library = libraryOf(setup);
    const id = (name: string) => {
      const found = [...library.tables.collection.values()].find((c) => c.name === name);
      if (!found) throw new Error(`no collection ${name}`);
      return found.id;
    };
    const client = createCoreClient(inProcessTransport(library.connect()));
    if (setup.to) void client.call("collections.saveHere", { id: id(setup.to) });
    window.__savesHere = { library, agent: storyAgent(library), id };
    const view = setup.view === "inbox" ? "inbox" : setup.view && `collection:${id(setup.view)}`;
    return {
      client,
      host: { mediaUrl, preferences: storyPreferences({}) } satisfies HostServices,
      initial: (view ? { view } : {}) as InitialState,
    };
  });
  return <App client={env.client} host={env.host} initial={env.initial} />;
}

export default {
  title: "App/Saves Here",
  component: SavesHereStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof SavesHereStory>;
type Story = StoryObj<typeof SavesHereStory>;

/** The collection that takes new items, open. */
export const InIt: Story = { args: { to: "Trade Show", view: "Trade Show" } };
/** A long name inside another collection. */
export const LongAndNested: Story = { args: { to: LONG, view: LONG } };
export const TheInbox: Story = { args: { to: "Trade Show", view: "inbox" } };
export const TheInboxLong: Story = { args: { to: LONG, view: "inbox" }, tags: ["no-snap"] };
export const EmptyInbox: Story = {
  args: { to: "Trade Show", view: "inbox", inbox: 0 },
  tags: ["no-snap"],
};
/** Nothing is set yet. */
export const Before: Story = { args: { view: "Trade Show" }, tags: ["no-snap"] };
