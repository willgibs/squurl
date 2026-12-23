// Boards in the whole window, on the museum pictures (apps/workbench/museum): the page of covers,
// an open board and the ways to one. The core is the mock, and every command the window sends it is
// kept, so a test can say what was sent and read what is on the board afterwards.
import type { ResultOf } from "@squurl/api/commands";
import { BOARD_NODES_MAX } from "@squurl/api/limits";
import type {
  AddInput,
  Board,
  BoardID,
  BoardOp,
  BoardTextInput,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import {
  App,
  type BoardPictureOut,
  type BoardPictureWanted,
  type HostFiles,
  type HostServices,
  type InitialState,
} from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { MUSEUM_BOARDS } from "../../museum/boards.ts";
import museum from "../../museum/library.json";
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
      /** In the stories with the Mac's way in: what the next drop or paste carried. */
      carried?: HostFiles;
      /** How often what was carried was let go of. */
      released: number;
      /** With the Mac's way out: what was asked of a board's picture, in its order. */
      pictures: { what: keyof BoardPictureOut; picture: BoardPictureWanted | null }[];
      /** What each of those waits for, and what it answers: false for a save given up, an error. */
      drawing?: Promise<boolean>;
      /** The Mac's save panel: open until this is answered, false when it was given up. */
      askingWhere?: Promise<boolean>;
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
  /** Files come in by path and a board's picture goes out, as in the Mac app. */
  mac?: boolean;
  /** This many of the open board's files are gone from the library. */
  lost?: number;
  initial?: InitialState;
  /** Changes to the library before the window opens. */
  prepare?(client: CoreClient, boards: readonly Board[]): Promise<void>;
}

const PICTURES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
/** What was added by its bytes in this story, which no server has. */
const added = new Map<ItemID, string>();
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const own = added.get(item.id);
  if (own !== undefined) return own;
  const file = item.sourceUrl === undefined ? undefined : PICTURES.get(item.sourceUrl);
  if (file !== undefined) return samplePicture(file, use, size);
  // As the Mac app answers: an address for whatever is kept as a file, with or without a picture.
  // An item whose record is not here yet has no name.
  return item.fileName === undefined ? undefined : `./samples/none/${item.id}.webp`;
};

/** Says what it was asked and draws nothing. */
const standInPicture: BoardPictureOut = (() => {
  const ask = async (what: keyof BoardPictureOut, picture: BoardPictureWanted | null) => {
    window.__boards?.pictures.push({ what, picture });
    return (await window.__boards?.drawing) ?? true;
  };
  return {
    ready: async (picture) => void (await ask("ready", picture)),
    save: async (picture) =>
      (await ask("save", picture)) && ((await window.__boards?.askingWhere) ?? true),
    copy: async (picture) => void (await ask("copy", picture)),
    dragOut: async (picture) => ((await ask("dragOut", picture)) ? "copy" : "none"),
  };
})();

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
function made(names: readonly string[]): typeof MUSEUM_BOARDS {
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

function given(boards: Boards): typeof MUSEUM_BOARDS {
  switch (boards) {
    case "samples":
      return MUSEUM_BOARDS;
    case "none":
      return [];
    case "one":
      return MUSEUM_BOARDS.slice(0, 1);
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

function BoardsStory({
  boards = "samples",
  bare,
  open,
  mac,
  lost = 0,
  initial,
  prepare,
}: Setup): ReactElement {
  const [env] = useState(() => {
    const library = bare
      ? new MockLibrary({ items: 0, agentAccess: true })
      : new MockLibrary({ library: { ...museum, boards: given(boards) }, agentAccess: true });
    const core = createCoreClient(inProcessTransport(library.connect()));
    const sent: { command: string; input: unknown }[] = [];
    const gone = new Set<ItemID>();
    const client: CoreClient = {
      subscribe: core.subscribe,
      ...(core.onReconnect ? { onReconnect: core.onReconnect.bind(core) } : {}),
      call: ((command: string, input: unknown, ...rest: unknown[]) => {
        sent.push({ command, input });
        if (gone.size > 0 && command === "items.media") {
          const { ids, variant } = input as { ids: ItemID[]; variant: string };
          const missing = ids.filter((id) => gone.has(id));
          if (variant === "original") return Promise.resolve({ media: [], missing, pending: [] });
        }
        const answer = (core.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
          command,
          input,
          ...rest,
        );
        if (command !== "items.add") return answer;
        const { inputs } = input as { inputs: AddInput[] };
        return answer.then((result) => {
          for (const o of (result as ResultOf<"items.add">).outcomes) {
            const from = inputs[o.index];
            if (o.status === "added" && from?.kind === "data")
              added.set(o.id, `data:${from.mime};base64,${from.base64}`);
          }
          return result;
        });
      }) as CoreClient["call"],
    };
    const carried = async (): Promise<HostFiles> => ({
      ...(window.__boards?.carried ?? { paths: [] }),
      done: () => {
        if (window.__boards) window.__boards.released++;
      },
    });
    const host: HostServices = {
      mediaUrl,
      preferences: storyPreferences({}),
      ...(mac
        ? {
            intake: { drop: carried, paste: carried, choose: async () => ({ paths: [] }) },
            boardPicture: standInPicture,
            windowControls: true,
            // Which files are missing is asked only where files can be shown.
            ...(lost > 0 ? { reveal: async () => {} } : {}),
          }
        : {}),
    };
    const agent = createCoreClient(
      inProcessTransport(
        library.connect({
          kind: "agent",
          name: "Claude Desktop",
          scopes: ["read", "add", "organize", "canvas"],
        }),
      ),
    );
    return { library, core, client, host, sent, agent, gone };
  });
  const [ready, setReady] = useState<{ board?: BoardID } | null>(null);
  const [mount, setMount] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, before the window opens.
  useEffect(() => {
    const { library, core, client, agent, sent, gone } = env;
    const again = () => setMount((n) => n + 1);
    window.__boards = { library, client, agent, sent, again, released: 0, pictures: [] };
    void (async () => {
      const list = () => core.call("boards.list", {}).then((l) => l.boards);
      await prepare?.(core, await list());
      const id = (await list()).find((b) => b.name === open)?.id;
      if (id && lost > 0) {
        const { nodes } = await core.call("boards.get", { id });
        for (const itemId of nodes.flatMap((n) => n.item?.itemId ?? []).slice(0, lost))
          gone.add(itemId);
      }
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
/** The same where files come in by path, as in the Mac app. */
export const OpenMac: Story = { args: { open: "Poster wall", initial: page, mac: true } };
/** One whose name is as long as a name may be. */
export const OpenLongName: Story = {
  args: { boards: "names", open: LONG, initial: page },
};
/** The same in the Mac's window, which has more in the same row. */
export const OpenLongNameMac: Story = {
  args: { boards: "names", open: LONG, initial: page, mac: true },
};
/** One that takes only three more things. */
export const OpenNearlyFull: Story = {
  args: {
    open: "Poster wall",
    initial: page,
    mac: true,
    prepare: async (client, boards) => {
      const id = boards.find((b) => b.name === "Poster wall")?.id as BoardID;
      const { nodes } = await client.call("boards.get", { id });
      const color = { color: "#7a8c5b" };
      await client.call("boards.applyOps", {
        id,
        ops: Array.from({ length: BOARD_NODES_MAX - 3 - nodes.length }, (_, i) => ({
          op: "add" as const,
          node: { x: (i % 50) * 30, y: 1200 + Math.floor(i / 50) * 30, w: 24, h: 24, color },
        })),
      });
    },
  },
};
/** Lays things on the board "A", which is empty but for them. */
const onEmpty =
  (ops: (ids: readonly ItemID[]) => BoardOp[]) =>
  async (client: CoreClient, boards: readonly Board[]): Promise<void> => {
    const id = boards.find((b) => b.name === "A")?.id as BoardID;
    const { nodes } = await client.call("boards.get", { id });
    const { rows } = await client.call("items.query", { filter: {}, sort: "newest", limit: 500 });
    const gone = nodes.map((n) => ({ op: "remove" as const, id: n.id }));
    await client.call("boards.applyOps", { id, ops: [...gone, ...ops(rows.map((r) => r[0]))] });
  };
/** The same numbers each time, from 0 to 1. */
function dice(seed: number): () => number {
  let at = seed;
  return () => {
    at = (at * 16807) % 2147483647;
    return at / 2147483647;
  };
}
const frameID = (n: number) => `nod_${String(n).padStart(26, "0")}` as NodeID;

/** As a person leaves it: pictures dropped over each other, words, an arrow, a frame half full. */
export const OpenHeap: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    prepare: onEmpty((ids) => {
      const roll = dice(11);
      const cover = frameID(1);
      return [
        ...ids.slice(0, 14).map((itemId) => ({
          op: "add" as const,
          node: {
            x: Math.round(roll() * 1300),
            y: Math.round(roll() * 700),
            w: Math.round(180 + roll() * 260),
            item: { itemId },
          },
        })),
        {
          op: "add",
          node: { id: cover, x: 1800, y: 40, w: 520, h: 640, frame: { title: "Cover" } },
        },
        ...ids.slice(14, 19).map((itemId) => ({
          op: "add" as const,
          node: {
            x: Math.round(1820 + roll() * 260),
            y: Math.round(60 + roll() * 380),
            w: 200,
            item: { itemId },
            frameId: cover,
          },
        })),
        {
          op: "add",
          node: {
            x: 0,
            y: -150,
            w: 700,
            h: 100,
            text: { text: "Autumn", size: "xl", face: "serif" },
          },
        },
        {
          op: "add",
          node: {
            x: 1500,
            y: 820,
            w: 280,
            h: 46,
            text: { text: "This wave for the endpapers, one color, no outline.", size: "s" },
          },
        },
        {
          op: "add",
          node: { x: 1640, y: 690, w: 150, h: 110, arrow: { start: "bottom_left", bend: -0.15 } },
        },
      ];
    }),
  },
};
/** Several hundred things, as an agent or a long year leaves them. */
export const OpenCrowded: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    prepare: onEmpty((ids) => {
      const roll = dice(23);
      return Array.from({ length: 480 }, (_, i) => {
        const [x, y] = [Math.round(roll() * 5200), Math.round(roll() * 3400)];
        if (i % 9 === 4)
          return {
            op: "add",
            node: {
              x,
              y,
              w: 260,
              h: 69,
              text: { text: `Note ${i}: keep this one near`, size: "m" },
            },
          };
        if (i % 9 === 7)
          return {
            op: "add",
            node: {
              x,
              y,
              w: 74,
              h: 102,
              color: { color: `#${(i * 34567).toString(16).padStart(6, "0").slice(-6)}` },
            },
          };
        const itemId = ids[i % ids.length] as ItemID;
        return { op: "add", node: { x, y, w: Math.round(160 + roll() * 220), item: { itemId } } };
      });
    }),
  },
};
/** Words as people really write them: long, unbroken, in other scripts, and on pictures. */
export const OpenWords: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    prepare: onEmpty((ids) => {
      const at = (x: number, y: number, w: number, h: number, text: BoardTextInput) => ({
        op: "add" as const,
        node: { x, y, w, h, text },
      });
      return [
        ...ids.slice(0, 4).map((itemId, i) => ({
          op: "add" as const,
          node: { x: i * 340, y: 0, w: 320, item: { itemId } },
        })),
        at(20, 20, 280, 66, { text: "On a picture, in white", color: "#ffffff" }),
        at(360, 20, 280, 66, { text: "On a picture, as it comes" }),
        at(0, 620, 280, 300, { text: `${LONG}. ${LONG}.`, size: "s" }),
        at(340, 620, 360, 99, { text: LONG.replaceAll(" ", "") }),
        at(760, 620, 520, 100, { text: "أفكار للألوان والخطوط", size: "l", align: "right" }),
        at(760, 760, 520, 50, { text: "青と金の屏風", size: "l", face: "serif" }),
        at(760, 860, 360, 33, {
          text: "\u{1F469}\u{1F3FD}\u200D\u{1F3A8} e\u0301te\u0301 \uFB01n",
          face: "mono",
        }),
      ];
    }),
  },
};
/** A board made with nothing on it, in a library with nothing in it: in the picture matrix too. */
export const OpenBare: Story = {
  tags: ["!no-snap", "snap-wide"],
  args: {
    bare: true,
    open: "Ideas",
    initial: page,
    prepare: async (client) => {
      await client.call("boards.create", { name: "Ideas" });
    },
  },
};
/** A strip of pictures side by side, and one of pictures under each other. */
const strip = (count: number, down: boolean) =>
  onEmpty((ids) =>
    ids.slice(0, count).map((itemId, i) => ({
      op: "add" as const,
      node: { x: down ? 0 : i * 420, y: down ? i * 640 : 0, w: 400, h: 300, item: { itemId } },
    })),
  );
export const OpenWide: Story = {
  args: { boards: "names", open: "A", initial: page, mac: true, prepare: strip(24, false) },
};
export const OpenTall: Story = {
  args: { boards: "names", open: "A", initial: page, mac: true, prepare: strip(16, true) },
};
/** Files that are gone from the library, one of them twice on the board. */
export const OpenLost: Story = {
  args: { open: "Poster wall", initial: page, mac: true, lost: 1 },
};
/** Frames with long titles, the same title, and none. */
export const OpenFrames: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    prepare: onEmpty((ids) =>
      ["Front cover", "Back cover, with the bar code and the price", "", "Spine", "", LONG].flatMap(
        (title, i) => {
          const id = frameID(i + 1);
          const [x, y] = [(i % 3) * 560, Math.floor(i / 3) * 720];
          return [
            { op: "add" as const, node: { id, x, y, w: 480, h: 620, frame: { title } } },
            {
              op: "add" as const,
              node: {
                x: x + 40,
                y: y + 40,
                w: 400,
                item: { itemId: ids[i] as ItemID },
                frameId: id,
              },
            },
            {
              op: "add" as const,
              node: {
                x: x + 40,
                y: y + 540,
                w: 400,
                h: 33,
                text: { text: `Page ${i + 1}`, size: "m" as const },
                frameId: id,
              },
            },
          ];
        },
      ),
    ),
  },
};
/** A board made with nothing on it. */
export const OpenEmpty: Story = {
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
