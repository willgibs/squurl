// Boards in the whole window, on the museum pictures of the sample library: the page of covers,
// an open board and the ways to one. The core is the mock, and every command the window sends it is
// kept, so a test can say what was sent and read what is on the board afterwards.
import type { Board, BoardID, ItemID } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { museumPicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { SAMPLE_BOARDS } from "@squurl/core-mock/sample-boards";
import museum from "@squurl/core-mock/sample-library";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    __boards?: {
      library: MockLibrary;
      /** The window's own client: what it sends is in `sent`. */
      client: CoreClient;
      /** Another client of the same library, with an agent's name. */
      agent: CoreClient;
      sent: { command: string; input: unknown }[];
      /** Draws the window anew on the same library, as closing and opening it does. */
      again(): void;
    };
  }
}

type Boards = "samples" | "none" | "one" | "many" | "names";

interface Setup {
  boards?: Boards;
  /** The library holds nothing at all. */
  bare?: boolean;
  /** Opens the board of this name. */
  open?: string;
  initial?: InitialState;
  /** Changes to the library before the window opens. */
  prepare?(client: CoreClient, boards: readonly Board[]): Promise<void>;
}

const PICTURES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const file = item.sourceUrl === undefined ? undefined : PICTURES.get(item.sourceUrl);
  if (file !== undefined) return museumPicture(file, use, size);
  // As the Mac app answers: an address for whatever is kept as a file, with or without a picture.
  return item.mime === undefined ? undefined : `./samples/none/${item.id}.webp`;
};

const FILES = museum.items.map((i) => i.file);
const LONG =
  "Everything for the autumn catalogue, first and second round, with the covers that were nearly chosen and the two that came back";
const NAMES = [
  "Autumn catalogue",
  "Type on dark",
  "Packaging, round two",
  "Interiors",
  "Reds",
  "Signs and shopfronts",
  "Book covers",
  "Birds",
  "Maps",
  "Textiles",
  "Ceramics",
  "Ukiyo-e skies",
];
const DAY = 86_400_000;

/** Boards of differing size, shape and age, by name. */
function made(names: readonly string[]): typeof SAMPLE_BOARDS {
  const layouts = ["rows", "columns", "grid"] as const;
  return names.map((name, i) => ({
    name,
    age: (i * i * 0.4 + 0.02) * DAY,
    blocks: [
      {
        layout: layouts[i % 3] as (typeof layouts)[number],
        at: { x: 0, y: 0 },
        pictures: Array.from(
          { length: [6, 9, 4, 14, 1, 8, 22, 3][i % 8] as number },
          (_, n) => FILES[(i * 7 + n * 3) % FILES.length] as string,
        ),
      },
    ],
  }));
}

function given(boards: Boards): typeof SAMPLE_BOARDS {
  switch (boards) {
    case "samples":
      return SAMPLE_BOARDS;
    case "none":
      return [];
    case "one":
      return SAMPLE_BOARDS.slice(0, 1);
    case "many":
      return made([...NAMES, ...NAMES.map((n) => `${n} 2`)]);
    case "names":
      return made([
        LONG,
        "",
        "أفكار للألوان والخطوط",
        LONG.replaceAll(" ", ""),
        "A",
        "青と金の屏風",
      ]);
  }
}

function BoardsStory({ boards = "samples", bare, open, initial, prepare }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = bare
      ? new MockLibrary({ items: 0, agentAccess: true })
      : new MockLibrary({ library: { ...museum, boards: given(boards) }, agentAccess: true });
    const core = createCoreClient(inProcessTransport(library.connect()));
    const sent: { command: string; input: unknown }[] = [];
    const client: CoreClient = {
      subscribe: core.subscribe,
      ...(core.onReconnect ? { onReconnect: core.onReconnect.bind(core) } : {}),
      call: ((command: string, input: unknown, ...rest: unknown[]) => {
        sent.push({ command, input });
        return (core.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
          command,
          input,
          ...rest,
        );
      }) as CoreClient["call"],
    };
    const host: HostServices = { mediaUrl, preferences: storyPreferences({}) };
    const agent = createCoreClient(
      inProcessTransport(
        library.connect({
          kind: "agent",
          name: "Claude Desktop",
          scopes: ["read", "add", "organize", "canvas"],
        }),
      ),
    );
    return { library, core, client, host, sent, agent };
  });
  const [ready, setReady] = useState<{ board?: BoardID } | null>(null);
  const [mount, setMount] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, before the window opens.
  useEffect(() => {
    const { library, core, client, agent, sent } = env;
    window.__boards = { library, client, agent, sent, again: () => setMount((n) => n + 1) };
    void (async () => {
      const list = await core.call("boards.list", {});
      await prepare?.(core, list.boards);
      const id = list.boards.find((b) => b.name === open)?.id;
      setReady(id ? { board: id } : {});
    })();
  }, [env]);
  if (!ready) return <div data-settling="" />;
  const at = { ...initial, ...(ready.board ? { board: ready.board } : {}) };
  return <App key={mount} client={env.client} host={env.host} initial={at} />;
}

export default {
  title: "App/Boards",
  component: BoardsStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof BoardsStory>;
type Story = StoryObj<typeof BoardsStory>;

const page: InitialState = { mode: "boards" };

/** The sample library's three boards. */
export const Page: Story = { args: { initial: page } };
export const None: Story = { args: { boards: "none", initial: page } };
export const One: Story = { args: { boards: "one", initial: page } };
export const Many: Story = { args: { boards: "many", initial: page } };
/** The longest names, none, another direction, one word that never breaks. */
export const Names: Story = { args: { boards: "names", initial: page } };
/** A window on a library without anything in it: in the picture matrix, as it has no photograph. */
export const Bare: Story = { args: { bare: true, initial: page }, tags: ["!no-snap", "snap-wide"] };

/** A board over the window. */
export const Open: Story = { args: { open: "Poster wall", initial: page } };
/** One whose name is as long as a name may be. */
export const OpenLongName: Story = {
  args: { boards: "names", open: LONG, initial: page },
};
/** A board made with nothing on it: in the picture matrix too. */
export const OpenEmpty: Story = {
  tags: ["!no-snap", "snap-wide"],
  args: {
    boards: "names",
    open: "A",
    initial: page,
    prepare: async (client, boards) => {
      const id = boards.find((b) => b.name === "A")?.id as BoardID;
      const { nodes } = await client.call("boards.get", { id });
      await client.call("boards.applyOps", {
        id,
        ops: nodes.map((n) => ({ op: "remove" as const, id: n.id })),
      });
    },
  },
};

const onBoard = async (client: CoreClient, boards: readonly Board[]): Promise<ItemID[]> => {
  const id = boards.find((b) => b.name === "Poster wall")?.id as BoardID;
  const { nodes } = await client.call("boards.get", { id });
  return nodes.flatMap((n) => n.item?.itemId ?? []);
};
/** Two of its things are in the Trash and one is deleted forever. */
export const Gone: Story = {
  args: {
    open: "Poster wall",
    initial: page,
    prepare: async (client, boards) => {
      const ids = await onBoard(client, boards);
      const [a, b, c] = ids as [ItemID, ItemID, ItemID];
      await client.call("items.trash", { ids: [a, b, c] });
      await client.call("items.deleteForever", { ids: [c] });
    },
  },
};

/** The library, from where a board is made of what is selected. */
export const Library: Story = { args: {} };
/** The same with a selection. */
export const Selected: Story = { args: { initial: { select: 5 } } };
/** Boards in the Trash, over the items there. */
export const Trash: Story = {
  args: {
    initial: { view: "trash" },
    prepare: async (client, boards) => {
      await client.call("items.trash", { ids: (await onBoard(client, boards)).slice(0, 3) });
      await client.call("boards.trash", { ids: boards.slice(0, 2).map((b) => b.id) });
    },
  },
};
