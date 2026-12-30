// A collection as one file: the panel that makes one, and the file as it is opened, looked around in and
// added, on two mock cores: what is looked at was saved by one and is opened by the other.
import type {
  CollectionFileLeftOut,
  CollectionID,
  CollectionsFileFactsResult,
} from "@squurl/api/types";
import {
  App,
  type CollectionFileOut,
  type CollectionFileWanted,
  type HostServices,
} from "@squurl/app";
import "@squurl/app/styles.css";
import { sampleHost } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary, type MockOptions, openedLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the person's own library, and what the host was asked to make of it. */
    __fileMock?: { library: MockLibrary; client: CoreClient; asked?: string[]; gone?: number[] };
  }
}

type Given = NonNullable<MockOptions["library"]>;
type GivenItem = Given["items"][number];

const own = museum as unknown as Given;
/** Each with a title of its own, by which the host here finds its picture. */
const all = own.items.filter((i, n) => own.items.findIndex((x) => x.title === i.title) === n);
const NAME = "Blue kitchen";
/** The collections inside it, and which of its pictures each has. */
const INSIDE: Record<string, string> = { Tiles: "Tilework", "Glass and clay": "Ceramics & glass" };
const isIn = (item: GivenItem, name: string | undefined) =>
  name !== undefined && item.collections?.includes(name) === true;

const HOUR = 3_600_000;

/** What the file holds, in the order its sender kept. */
function inFile(count: number, name: string, inside: boolean): GivenItem[] {
  const its = ["Ceramics & glass", "Tilework", "Objects"];
  const [clay = [], tiles = [], objects = []] = its.map((name) => all.filter((i) => isIn(i, name)));
  // Not one kind after the other.
  const first = clay.flatMap((item, n) =>
    [item, tiles[n], objects[n]].filter((i) => i !== undefined),
  );
  const pool = [...first, ...all.filter((i) => !first.includes(i))];
  return Array.from({ length: count }, (_, n) => {
    const item = pool[n % pool.length] as GivenItem;
    const child = Object.keys(INSIDE).find((k) => isIn(item, INSIDE[k]));
    return {
      ...item,
      age: (n + 1) * HOUR,
      collections: [name, ...(inside && child ? [child] : [])],
    };
  });
}

const sampleOf = (host: ReturnType<typeof sampleHost>["host"]): HostServices => {
  const { sample: _sample, ...rest } = host;
  return rest as HostServices;
};
const fileOf = new Map(all.map((i) => [i.title, i.file]));
const PATH = `/tmp/scratch/${NAME}.squurl`;

// ------------------------------------------------------------------ looking at it

interface Opened {
  count?: number;
  /** How many of them the library has. */
  already?: number;
  /** The library has a collection of its name, with so many of them. */
  same?: number;
  name?: string;
  inside?: boolean;
  /** The library has nothing in it yet: the start stands behind the page. */
  empty?: boolean;
  /** How many of its pictures are made by now, from the top left; all of them without it. */
  made?: number;
  /** A move waits for the test to take it on (`MockMoves.step`). */
  held?: boolean;
  /** What lies at the path instead of a collection that opens. */
  broken?: "newer" | "damaged";
  /** The collection on whose row in the sidebar it is dropped; without one it opens from Finder. */
  row?: string;
}

/** Drops a file on the row of `name`, as a hand does; false while the row is not there. */
function dropOn(name: string): boolean {
  const rows = [...document.querySelectorAll(".sq-shell-rail .sq-rail-row")];
  const row = rows.find((el) => el.textContent?.includes(name));
  if (!row) return false;
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File([new Uint8Array([1])], `${NAME}.squurl`));
  for (const type of ["dragenter", "dragover", "drop"])
    row.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
  return true;
}

/** What a sender's library saves as a file. */
async function sent(items: GivenItem[], name: string, inside: boolean) {
  const children = inside ? Object.keys(INSIDE).map((n) => ({ name: n, parent: name })) : [];
  const sender = new MockLibrary({ library: { collections: [{ name }, ...children], items } });
  const client = createCoreClient(inProcessTransport(sender.connect()));
  const { collections } = await client.call("collections.list");
  const { id } = collections.find((c) => c.name === name) ?? {};
  await client.call("collections.saveFile", { id: id as CollectionID, path: PATH });
  return sender.moves.fileAt(PATH);
}

function OpenedStory(p: Opened): ReactElement | null {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once for the story.
  useEffect(() => {
    const { count = 30, already = 0, same, name = NAME, inside = false } = p;
    const items = inFile(count, name, inside);
    const theirs = items.slice(already).map((i) => i.file);
    const library = new MockLibrary({
      library: {
        collections: p.empty ? [] : [...(same === undefined ? [] : [{ name }]), ...own.collections],
        items: (p.empty ? [] : all)
          .filter((i) => !theirs.includes(i.file))
          .map((i) => {
            const at = items.findIndex((x) => x.file === i.file);
            const joins = same !== undefined && at >= 0 && at < same;
            return joins ? { ...i, collections: [...(i.collections ?? []), name] } : i;
          }),
      },
    });
    library.moves.held = p.held === true;
    const { client, host } = sampleHost(createCoreClient(inProcessTransport(library.connect())), {
      pictureOf: (item) => fileOf.get(item.title ?? ""),
    });
    const first = new Set(items.slice(0, p.made ?? items.length).map((i) => i.title));
    // Each time it is given it is a copy of its own, which goes once nobody reads it any more.
    const gone: number[] = [];
    let copies = 0;
    const early = async () => {
      const copy = ++copies;
      return { paths: [PATH], collections: [PATH], done: () => gone.push(copy) };
    };
    const nothing = async () => ({ paths: [] });
    window.__fileMock = { library, client, gone };
    const mounted = {
      client,
      host: {
        ...sampleOf(host),
        preferences: storyPreferences({}),
        intake: {
          drop: early,
          paste: nothing,
          choose: nothing,
          opened: p.row ? nothing : early,
        },
        opened: (id) => {
          const looks = openedLibrary(library, id);
          if (!looks) throw new Error("nothing is open");
          const { client, host } = sampleHost(
            createCoreClient(inProcessTransport(looks.connection)),
            {
              pictureOf: (item) =>
                first.has(item.title ?? "") ? fileOf.get(item.title ?? "") : undefined,
            },
          );
          return { client, mediaUrl: host.mediaUrl };
        },
      } satisfies HostServices,
    };
    void sent(items, name, inside).then((saved) => {
      if (p.broken)
        library.moves.give(
          [
            {
              path: `${NAME}.squurl`,
              collection: {
                record: { name: NAME, items: [] },
                entries: {},
                ...(p.broken === "newer" ? { reads: 99 } : { cut: true }),
              },
            },
          ],
          "/tmp/scratch",
        );
      else if (saved) library.moves.write(PATH, saved, true);
      setEnv(mounted);
    });
  }, []);
  // The window is at rest before what it was given has opened: its code and its library come after.
  const [isSeen, setSeen] = useState(false);
  useEffect(() => {
    if (!env || isSeen) return;
    const { row } = p;
    let frame = 0;
    const seen = () => {
      if (document.querySelector(".sq-opened, .sq-move-panel")) setSeen(true);
      else frame = requestAnimationFrame(seen);
    };
    const look = () => {
      const isReady = !document.querySelector("[data-settling]:not([data-story-driving])");
      frame = requestAnimationFrame(row && !(isReady && dropOn(row)) ? look : seen);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [env, isSeen, p]);
  const coming = <span data-settling="" data-story-driving="" hidden />;
  if (!env) return coming;
  return (
    <>
      <App client={env.client} host={env.host} />
      {isSeen ? null : coming}
    </>
  );
}

// ------------------------------------------------------------------ making it

interface Made {
  count?: number;
  name?: string;
  /** What the file would be, for what the mock's pictures do not say. */
  facts?: Partial<Omit<CollectionsFileFactsResult, "leftOut">> & {
    leftOut?: Partial<CollectionFileLeftOut>;
  };
  /** What is found only once the file is made. */
  unchecked?: number;
  /** Why the core makes none. */
  refused?: string;
}

function MakingStory(p: Made): ReactElement {
  const [env] = useState(() => {
    const { count = 30, name = NAME } = p;
    const items = inFile(count, name, false);
    const mine = all.filter((i) => !items.some((x) => x.file === i.file));
    const { collections } = own;
    const library = new MockLibrary({
      library: { collections: [{ name }, ...collections], items: [...items, ...mine] },
    });
    const { client, host } = sampleHost(createCoreClient(inProcessTransport(library.connect())), {
      pictureOf: (item) => fileOf.get(item.title ?? ""),
    });
    const asked: string[] = [];
    window.__fileMock = { library, client, asked };
    const call = client.call.bind(client) as (...of: unknown[]) => Promise<unknown>;
    const told = (async (...of: unknown[]) => {
      const answer = (await call(...of)) as CollectionsFileFactsResult;
      if (of[0] !== "collections.fileFacts") return answer;
      const { leftOut, ...facts } = p.facts ?? {};
      return { ...answer, ...facts, leftOut: { ...answer.leftOut, ...leftOut } };
    }) as CoreClient["call"];
    const answer = async (what: string, file: CollectionFileWanted) => {
      asked.push(`${what} ${JSON.stringify({ ...file, id: "", version: "" })}`);
      if (p.refused) return { done: false, refused: p.refused };
      const { id, notes, details, descriptions, places } = file;
      const path = `/tmp/scratch/${file.name}.squurl`;
      const made = await client.call("collections.saveFile", {
        ...{ id, notes, details, descriptions, places, path, replace: true },
      });
      const leftOut = { ...made.leftOut, ...(places ? {} : p.facts?.leftOut) };
      return { done: true, file: { ...made, leftOut, unchecked: p.unchecked ?? 0 } };
    };
    const out: CollectionFileOut = {
      ready: async (file) => {
        if (file) await answer("ready", file);
      },
      save: (file) => answer("save", file),
      share: (file) => answer("share", file),
      dragOut: (file) => answer("drag", file),
    };
    const menu = { items: [] as string[], choose: (_command: string) => {} };
    return {
      client: { ...client, call: told },
      host: {
        ...sampleOf(host),
        preferences: storyPreferences({}),
        collectionFile: out,
        setMenuItems: (items) => {
          menu.items = items.filter((i) => i.enabled).map((i) => i.command);
        },
        onMenuCommand: (choose) => {
          menu.choose = choose;
          return () => {};
        },
      } satisfies HostServices,
      menu,
      name,
    };
  });
  const [id, setID] = useState<CollectionID | null>(null);
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    void env.client.call("collections.list").then(({ collections }) => {
      setID(collections.find((c) => c.name === env.name)?.id ?? null);
    });
  }, [env]);
  // As a person opens it: from the File menu, once that offers it.
  useEffect(() => {
    if (!id) return;
    let frame = 0;
    const seen = () => {
      const end = document.querySelector(".sq-file-panel-end p")?.textContent;
      if (end && !/items?$/.test(end)) setOpen(true);
      else frame = requestAnimationFrame(seen);
    };
    const look = () => {
      const isReady = !document.querySelector("[data-settling]:not([data-story-driving])");
      const isOffered = isReady && env.menu.items.includes("collection.saveFile");
      if (isOffered) env.menu.choose("collection.saveFile");
      frame = requestAnimationFrame(isOffered ? seen : look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [env, id]);
  const coming = <span data-settling="" data-story-driving="" hidden />;
  if (!id) return coming;
  return (
    <>
      <App client={env.client} host={env.host} initial={{ view: `collection:${id}` }} />
      {isOpen ? null : coming}
    </>
  );
}

const meta = {
  title: "Shell/Collection File",
  component: OpenedStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof OpenedStory>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Saved as a file: only its pictures, and nothing to ask about. */
export const Making: Story = { render: () => <MakingStory /> };
/** All that can be asked and said at once. */
export const MakingAsks: Story = {
  render: () => (
    <MakingStory
      name="Everything for the hotel in Trieste"
      facts={{
        notes: 6,
        details: 3,
        descriptions: 27,
        places: 4,
        byteSize: 48_000_000,
        leftOut: { hidden: 2, missing: 1, otherKinds: 1, places: 2 },
      }}
      unchecked={2}
    />
  ),
};
/** The disk is full. */
export const MakingRefused: Story = {
  render: () => <MakingStory refused="no_room" />,
  tags: ["no-snap"],
};
export const Opened: Story = { args: { inside: true } };
/** The first moment: every item at its shape and in its color, and no picture made yet. */
export const OpenedFirst: Story = { args: { inside: true, made: 0 } };
/** The pictures arrive from the top left. */
export const OpenedFilling: Story = { args: { inside: true, made: 7 } };
/** The first thing somebody ever does with Squurl, given such a file: nothing else is in the library. */
export const OpenedFromNothing: Story = {
  args: { inside: true, empty: true },
  tags: ["no-snap"],
};
export const OpenedThree: Story = { args: { count: 3, name: "Handles" } };
export const OpenedMany: Story = { args: { count: 90, name: "Everything for the hotel" } };
export const AlreadyHere: Story = { args: { inside: true, already: 12 } };
/** Add to Library asks where it goes: until then it looks like the one before. */
export const SameName: Story = {
  args: { inside: true, already: 12, same: 12 },
  tags: ["no-snap"],
};
/** Dropped on a collection in the sidebar: that is where it goes. */
export const OnRow: Story = { args: { inside: true, row: "Objects" } };
/** A collection of its name has all of it: there is nothing to add. */
export const AllHere: Story = { args: { inside: true, already: 30, same: 30 } };
/** For the tests: a move goes on when they say so. */
export const Held: Story = { args: { inside: true, held: true }, tags: ["no-snap"] };
export const RefusedBroken: Story = { args: { broken: "damaged" } };
export const RefusedNewer: Story = { args: { broken: "newer" } };
