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
  BoardTake,
  BoardTextInput,
  ItemID,
  NodeID,
  PictureSubject,
} from "@squurl/api/types";
import {
  App,
  type BoardFileOut,
  type BoardMovieWanted,
  type BoardPDFWanted,
  type BoardPictureOut,
  type BoardPictureWanted,
  type HostFiles,
  type HostServices,
  type InitialState,
  type LiftedOut,
  type LiftedUrl,
} from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { MUSEUM_BOARDS } from "../../museum/boards.ts";
import museum from "../../museum/library.json";
import { storyPreferences, withFakeHost } from "./fakeHost.ts";
import { leavable } from "./leavable.ts";
import loopUrl from "./media/bounce.gif?url";
import clipUrl from "./media/dusk.mp4?url";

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
      /** Whether the window's own buttons are out of sight, each time this was said. */
      buttonsHidden: boolean[];
      /** Whether a board is presented, each time this was said. */
      presenting: boolean[];
      /** With the Mac's way out: what was asked of a board's picture, in its order. */
      pictures: { what: keyof BoardPictureOut; picture: BoardPictureWanted | null }[];
      /** What was lifted out of the open picture, as it was asked for. */
      lifted: { what: keyof LiftedOut; of: Parameters<LiftedOut["ready"]>[0]; grab?: object }[];
      /** The same of a PDF. */
      pdfs: { what: "ready" | "save" | "stop"; pdf: BoardPDFWanted | null }[];
      /** And of a movie. */
      movies: { what: "ready" | "save" | "stop"; movie: BoardMovieWanted | null }[];
      /** Says how far the PDF or the movie is, as the Mac app does. */
      drawn?: (drawn: { done: number; of: number }) => void;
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
  /** The newest item is an animated picture, and another one a video. */
  moving?: boolean;
  /** Two round things can be lifted out of every picture. */
  lifts?: boolean;
  initial?: InitialState;
  /** Opens the newest item, with its Inspector. */
  item?: boolean;
  /** Changes to the library before the window opens. */
  prepare?(client: CoreClient, boards: readonly Board[]): Promise<void>;
}

const PICTURES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
/** What was added by its bytes in this story, which no server has. */
const added = new Map<ItemID, string>();
/** The video, as a blob once there is one: every engine can seek in that. */
let clip = clipUrl;
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const own = added.get(item.id);
  if (own !== undefined) return own;
  if (use === "play") return item.kind === "gif" ? loopUrl : clip;
  const file = item.sourceUrl === undefined ? undefined : PICTURES.get(item.sourceUrl);
  if (file !== undefined) return samplePicture(file, use, size);
  // As the Mac app answers: an address for whatever is kept as a file, with or without a picture.
  // An item whose record is not here yet has no name.
  return item.fileName === undefined ? undefined : `./samples/none/${item.id}.webp`;
};

/** Two discs, a quarter and three quarters across every picture, in shares of it. */
const DISCS = [0.25, 0.75].map((x): PictureSubject => {
  const ring = Array.from({ length: 24 }, (_, i) => {
    const turn = (i / 24) * 2 * Math.PI;
    return `${Math.round((x + 0.15 * Math.cos(turn)) * 1000)} ${Math.round((0.5 + 0.3 * Math.sin(turn)) * 1000)}`;
  });
  return {
    at: { x, y: 0.5 },
    crop: { x: x - 0.15, y: 0.2, w: 0.3, h: 0.6 },
    outline: `M${ring.join("L")}Z`,
  };
});
/** What is lifted out: the discs themselves, on a clear ground as large as the picture. */
const discs: LiftedUrl = (item, { at }) => {
  const some = DISCS.filter((d) => !at || at.some((p) => p.x === d.at.x));
  const shapes = some.map((d) => `<path d="${d.outline}" fill="#d9480f"/>`).join("");
  const size = `width="${item.width}" height="${item.height}"`;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 1000 1000" preserveAspectRatio="none">${shapes}</svg>`,
  )}`;
};

/** Says what it was asked and makes no file. */
const standInLifted: LiftedOut = {
  ready: async (of) => void window.__boards?.lifted.push({ what: "ready", of }),
  copy: async (of) => void window.__boards?.lifted.push({ what: "copy", of }),
  dragOut: async (of, grab) => {
    window.__boards?.lifted.push({ what: "dragOut", of, grab });
    return "copy";
  },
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

/** Says what it was asked and makes nothing; it waits for `drawing` as a picture does. */
function standInFile<Wanted>(
  note: (what: "ready" | "save" | "stop", file: Wanted | null) => void,
  made: { bytes: number; stands?: number },
): BoardFileOut<Wanted> {
  let give: (() => void) | undefined;
  const make = async () => {
    const stopped = new Promise<never>((_, fail) => {
      give = () => fail(new Error("something else was asked for"));
    });
    await Promise.race([window.__boards?.drawing, stopped]);
  };
  return {
    ready: async (file) => {
      note("ready", file);
      if (!file) return null;
      await make();
      return made;
    },
    save: async (file) => {
      note("save", file);
      if (!((await window.__boards?.askingWhere) ?? true)) return false;
      await make();
      return true;
    },
    stop: async () => {
      note("stop", null);
      give?.();
    },
    onDrawn: (listener) => {
      listeners.add(listener);
      if (window.__boards)
        window.__boards.drawn = (drawn) => {
          for (const hear of listeners) hear(drawn);
        };
      return () => listeners.delete(listener);
    },
  };
}
const listeners = new Set<(drawn: { done: number; of: number }) => void>();
const standInPDF = standInFile<BoardPDFWanted>(
  (what, pdf) => void window.__boards?.pdfs.push({ what, pdf }),
  { bytes: 9_340_000 },
);
const standInMovie = standInFile<BoardMovieWanted>(
  (what, movie) => void window.__boards?.movies.push({ what, movie }),
  { bytes: 24_100_000, stands: 0 },
);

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
  moving,
  lifts,
  initial,
  item,
  prepare,
}: Setup): ReactElement {
  const [env] = useState(() => {
    const library = bare
      ? new MockLibrary({ items: 0, agentAccess: true })
      : new MockLibrary({
          library: { ...museum, boards: given(boards) },
          agentAccess: true,
          ...(lifts && { subjects: () => DISCS }),
        });
    if (moving) {
      const rows = [...library.tables.item.values()].sort((a, b) => b.addedAt - a.addedAt);
      Object.assign(rows[0] ?? {}, { kind: "gif", mime: "image/gif" });
      Object.assign(rows[6] ?? {}, { kind: "video", mime: "video/mp4" });
    }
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
    const plain: HostServices = {
      mediaUrl,
      preferences: storyPreferences({}),
      ...(lifts && { liftedUrl: discs, lifted: standInLifted }),
      ...(mac
        ? {
            intake: { drop: carried, paste: carried, choose: async () => ({ paths: [] }) },
            boardPicture: standInPicture,
            boardPDF: standInPDF,
            boardMovie: standInMovie,
            windowControls: true,
            hideWindowButtons: (hidden: boolean) =>
              void window.__boards?.buttonsHidden.push(hidden),
            presentingBoard: (on: boolean) => void window.__boards?.presenting.push(on),
            // Which files are missing is asked only where files can be shown.
            ...(lost > 0 ? { reveal: async () => {} } : {}),
          }
        : {}),
    };
    const host = window.__useFakeHost ? withFakeHost(plain) : plain;
    const agent = createCoreClient(
      inProcessTransport(
        library.connect({
          kind: "agent",
          name: "Claude Desktop",
          scopes: ["read", "add", "organize", "canvas"],
        }),
      ),
    );
    return { library, core, client: leavable(client), host, sent, agent, gone };
  });
  const [ready, setReady] = useState<{ board?: BoardID } | null>(null);
  const [mount, setMount] = useState(0);
  const [opening, setOpening] = useState(item === true);
  useEffect(() => {
    if (ready && opening) void openNewest().then(() => setOpening(false));
  }, [ready, opening]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, before the window opens.
  useEffect(() => {
    const { library, core, client, agent, sent, gone } = env;
    const again = () => setMount((n) => n + 1);
    window.__boards = {
      library,
      client,
      agent,
      sent,
      again,
      released: 0,
      pictures: [],
      lifted: [],
      pdfs: [],
      movies: [],
      buttonsHidden: [],
      presenting: [],
    };
    void (async () => {
      if (moving) clip = URL.createObjectURL(await (await fetch(clipUrl)).blob());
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
  }, [env, moving]);
  if (!ready) return <div data-settling="" />;
  const at = { ...initial, ...(ready.board ? { board: ready.board } : {}) };
  return (
    <>
      <App key={mount} client={env.client} host={env.host} initial={at} />
      {opening ? <span data-settling="" hidden /> : null}
    </>
  );
}

/** Opens the newest item as Return does, and waits for the boards it is on. */
async function openNewest(): Promise<void> {
  const until = async <T,>(get: () => T | null | undefined): Promise<T> => {
    for (;;) {
      const v = get();
      if (v) return v;
      await new Promise((r) => requestAnimationFrame(r));
    }
  };
  const card = await until(() =>
    document.querySelector<HTMLElement>(".sq-grid [role='option'][data-idx='0']"),
  );
  await until(() => window.__squurlShell?.grid?.controller.record(0));
  card.focus();
  card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await until(() => document.querySelector(".sq-inspector-boards"));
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
/** Two pictures, the second over the first, out of which things can be lifted. */
export const OpenLift: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    lifts: true,
    prepare: onEmpty((ids) =>
      [0, 200].map((x, i) => ({
        op: "add" as const,
        node: { id: frameID(i + 1), x, y: 0, w: 400, h: 300, item: { itemId: ids[i] as ItemID } },
      })),
    ),
  },
};
/** What each picture is there for: many kinds, long words, Not This, in a frame and on a color. */
export const OpenTakes: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    prepare: onEmpty((ids) => {
      const picture = (i: number, x: number, y: number, w: number, take?: BoardTake) => ({
        op: "add" as const,
        node: {
          id: frameID(i + 1),
          x,
          y,
          w,
          item: { itemId: ids[i] as ItemID, ...(take ? { take } : {}) },
        },
      });
      const cover = frameID(30);
      const inCover = (op: ReturnType<typeof picture>) => ({
        ...op,
        node: { ...op.node, frameId: cover },
      });
      return [
        picture(0, 0, 0, 260, { kinds: ["type"], words: "how the numerals sit" }),
        picture(1, 300, 0, 260, { kinds: ["color", "mood"] }),
        picture(2, 600, 0, 180, { kinds: ["not_this"], words: "too busy" }),
        picture(3, 820, 0, 260),
        picture(4, 0, 480, 220, {
          kinds: ["layout", "detail"],
          words:
            "the thin rule under each name, and how much of the page is left with nothing on it",
        }),
        {
          op: "add" as const,
          node: { x: 270, y: 480, w: 300, h: 360, color: { color: "#1b3c6e" } },
        },
        picture(5, 300, 510, 220, { kinds: ["not_this", "type"] }),
        picture(6, 640, 480, 60, { kinds: ["color"], words: "this red" }),
        {
          op: "add" as const,
          node: { id: cover, x: 1140, y: 0, w: 420, h: 560, frame: { title: "Cover" } },
        },
        inCover(picture(7, 1160, 20, 380, { kinds: ["mood"], words: "quiet, late in the day" })),
        {
          op: "add" as const,
          node: { x: 820, y: 520, w: 260, h: 66, text: { text: "Nothing that shouts." } },
        },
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
// ------------------------------------------------------------------ to be presented

type NodeOp = Extract<BoardOp, { op: "add" }>;
type Node = NodeOp["node"];
const put = (node: Node): NodeOp => ({ op: "add", node });
const frame = (n: number, title: string, x: number, y: number, w: number, h: number) =>
  put({ id: frameID(n), x, y, w, h, frame: { title } });
/** What stands in a frame, measured from its corner. */
const inside = (n: number, [fx, fy]: readonly [number, number], nodes: readonly Node[]) =>
  nodes.map((o) => put({ ...o, x: o.x + fx, y: o.y + fy, frameId: frameID(n) }));
type Say = Partial<Omit<BoardTextInput, "text">>;
const say = (text: string, x: number, y: number, w: number, style: Say = {}): Node => ({
  x,
  y,
  w,
  h: 40,
  text: { text, ...style },
});

/** As a designer has it on the last day: six pages, notes to themselves between them. */
const pages = (ids: readonly ItemID[]): NodeOp[] => {
  const pic = (i: number, x: number, y: number, w: number): Node => ({
    x,
    y,
    w,
    item: { itemId: ids[i] as ItemID },
  });
  const [cover, water, vessels, blues, pattern, end] = [
    [0, 0],
    [1320, 30],
    [2640, -20],
    [0, 900],
    [1320, 900],
    [2100, 880],
  ] as const;
  const swatch = (color: string, i: number): Node => ({
    x: 80 + i * 130,
    y: 520,
    w: 114,
    h: 150,
    color: { color },
  });
  return [
    // Made out of order: the order they are shown in is where they lie.
    frame(5, "Pattern", ...pattern, 660, 1000),
    frame(1, "Cover", ...cover, 1200, 750),
    frame(3, "Vessels", ...vessels, 1200, 750),
    frame(2, "Water", ...water, 1200, 750),
    frame(6, "What comes next", ...end, 1200, 750),
    frame(4, "", ...blues, 1200, 750),
    ...inside(1, cover, [
      say("Blue, in all its forms", 80, 96, 560, { size: "xl", face: "serif" }),
      say("Autumn catalogue, first round", 84, 640, 480, { size: "m", muted: true }),
      pic(1, 700, 70, 560),
    ]),
    ...inside(2, water, [
      pic(6, 80, 80, 300),
      pic(31, 410, 80, 300),
      pic(3, 740, 80, 380),
      say(
        "Four prints, one sea. The line of the horizon carries from page to page.",
        740,
        380,
        380,
      ),
      say("Hiroshige, Hokusai", 80, 640, 480, { size: "s", muted: true }),
    ]),
    ...inside(3, vessels, [
      pic(0, 80, 90, 370),
      pic(28, 480, 90, 640),
      say("Turquoise holds the light", 480, 590, 640, { size: "l", face: "serif" }),
    ]),
    ...inside(4, blues, [
      say("Five blues", 80, 80, 700, { size: "xl", face: "serif" }),
      say("Taken from the prints, not from a fan of samples.", 84, 200, 480, { muted: true }),
      ...["#0f2d52", "#2f5d8c", "#6d9dc0", "#a9c9d6", "#e4ecea"].map(swatch),
      pic(14, 800, 80, 560),
    ]),
    ...inside(5, pattern, [pic(22, 40, 40, 580), pic(5, 40, 480, 580)]),
    ...inside(6, end, [
      say("What comes next", 80, 80, 900, { size: "l", face: "serif" }),
      say(
        "Paper samples on Tuesday\nSecond round of covers by the 14th\nPhotographs of the last three vessels",
        80,
        170,
        700,
      ),
    ]),
    put(say("Ask about the paper before showing this!", 1210, 780, 360, { size: "s" })),
    put({ ...pic(42, 3400, 860, 260) }),
    put({ x: 2500, y: 780, w: 200, h: 90, arrow: { start: "top_left", bend: 0.2 } }),
  ];
};
/** Pages to be presented, with working notes between them. */
export const Present: Story = {
  args: { boards: "names", open: "A", initial: page, mac: true, prepare: onEmpty(pages) },
};
/** With an animated picture on one page and a video on another. */
export const PresentMoving: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    moving: true,
    prepare: onEmpty(pages),
  },
};
export const PresentOne: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    prepare: onEmpty((ids) =>
      pages(ids).filter((o) => [o.node.id, o.node.frameId].includes(frameID(3))),
    ),
  },
};
/** Without a frame: the whole of it, then its pictures. */
export const PresentPictures: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    prepare: onEmpty((ids) => [
      ...[
        [0, 0, 0, 300],
        [7, 340, 20, 420],
        [12, 800, 0, 280],
        [26, 1110, 10, 220],
        [16, 0, 500, 460],
        [37, 500, 480, 260],
        [47, 800, 500, 400],
      ].map(([i, x, y, w]) =>
        put({
          x: x as number,
          y: y as number,
          w: w as number,
          item: { itemId: ids[i as number] as ItemID },
        }),
      ),
      put(say("This one for the cover", 820, 60, 220)),
      put({ x: 1240, y: 520, w: 90, h: 90, color: { color: "#6d9dc0" } }),
      put({ x: 1040, y: 440, w: 120, h: 60, arrow: { start: "bottom_right", bend: 0.3 } }),
    ]),
  },
};
/** What a frame should not be: empty, in another, a ribbon, a pole, overfull, too fine to read. */
export const PresentAwkward: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    prepare: onEmpty((ids) => {
      const pic = (i: number, x: number, y: number, w: number): Node => ({
        x,
        y,
        w,
        item: { itemId: ids[i] as ItemID },
      });
      return [
        frame(1, "Empty", 0, 0, 800, 500),
        frame(2, "Around another", 1000, 0, 1600, 1000),
        ...inside(2, [1000, 0], [pic(3, 80, 80, 700), say("The one that matters", 900, 80, 500)]),
        frame(3, "In it", 1900, 400, 500, 320),
        ...inside(3, [1900, 400], [pic(16, 40, 30, 400)]),
        frame(4, "Ribbon", 0, 1200, 4000, 260),
        ...inside(
          4,
          [0, 1200],
          Array.from({ length: 14 }, (_, i) => pic(i, 30 + i * 280, 30, 130)),
        ),
        frame(5, "Pole", 0, 1600, 260, 3000),
        ...inside(
          5,
          [0, 1600],
          Array.from({ length: 9 }, (_, i) => pic(i + 15, 30, 30 + i * 325, 200)),
        ),
        frame(6, "Over every edge", 700, 1700, 900, 600),
        ...inside(
          6,
          [700, 1700],
          [
            pic(20, -160, -120, 520),
            pic(23, 560, 360, 560),
            pic(9, 600, -90, 380),
            pic(33, -90, 380, 420),
          ],
        ),
        frame(7, LONG, 2000, 1700, 3200, 2000),
        ...inside(
          7,
          [2000, 1700],
          [
            pic(38, 100, 100, 1400),
            ...Array.from({ length: 24 }, (_, i) =>
              say(
                `Note ${i + 1}. Shelf mark, date and the hand that wrote it, as the card in the drawer says.`,
                1620 + (i % 4) * 380,
                100 + Math.floor(i / 4) * 300,
                330,
                { size: "s" },
              ),
            ),
          ],
        ),
      ];
    }),
  },
};
/** Between two pages a strip far wider than high, and a column far higher than wide. */
export const PresentLong: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    prepare: onEmpty((ids) => {
      const pic = (i: number, x: number, y: number, w: number, h: number): Node => ({
        x,
        y,
        w,
        h,
        item: { itemId: ids[i] as ItemID },
      });
      const caption = (n: number, x: number, y: number): Node =>
        say(`Plate ${n}`, x, y, 240, { size: "s", muted: true });
      /** One after another, `gap` apart: where each begins. */
      const starts = (sides: readonly number[], first: number, gap: number) =>
        sides.map((_, i) => sides.slice(0, i).reduce((at, side) => at + side + gap, first));
      const across = [540, 270, 500, 500, 250, 470, 480, 500, 560, 250, 480, 500];
      const down = [300, 320, 330, 540, 560, 600, 500];
      const strip = [0, 900] as const;
      const column = [0, 1700] as const;
      const [lefts, tops] = [starts(across, 60, 60), starts(down, 130, 90)];
      return [
        frame(1, "Before", 0, 0, 1200, 750),
        ...inside(1, [0, 0], [pic(1, 80, 80, 520, 580), say("What came before", 680, 80, 420)]),
        frame(2, "The strip", ...strip, 6080, 600),
        ...inside(2, strip, [
          say("From the first print to the last", 60, 40, 900, { size: "l", face: "serif" }),
          ...across.flatMap((w, i) => [
            pic(i + 2, lefts[i] as number, 130, w, 380),
            caption(i + 1, lefts[i] as number, 526),
          ]),
        ]),
        frame(3, "The column", ...column, 520, 3900),
        ...inside(3, column, [
          say("Top to bottom", 40, 40, 440, { size: "l", face: "serif" }),
          ...down.flatMap((h, i) => [
            pic(20 + i * 3, 40, tops[i] as number, 440, h),
            caption(i + 13, 40, (tops[i] as number) + h + 12),
          ]),
        ]),
        frame(4, "After", 900, 1700, 1200, 750),
        ...inside(4, [900, 1700], [say("What comes after", 80, 80, 900, { size: "l" })]),
      ];
    }),
  },
};
/** Sixty frames with eight things each. */
export const PresentMany: Story = {
  args: {
    boards: "names",
    open: "A",
    initial: page,
    mac: true,
    prepare: onEmpty((ids) =>
      Array.from({ length: 60 }, (_, f) => {
        const at = [(f % 10) * 1000, Math.floor(f / 10) * 720] as const;
        return [
          frame(f + 1, `Page ${f + 1}`, ...at, 900, 600),
          ...inside(f + 1, at, [
            ...Array.from({ length: 7 }, (_, i) => ({
              x: 40 + (i % 4) * 210,
              y: 90 + Math.floor(i / 4) * 250,
              w: 150,
              item: { itemId: ids[(f * 7 + i) % ids.length] as ItemID },
            })),
            say(`Page ${f + 1}`, 40, 30, 400),
          ]),
        ];
      }).flat(),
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

/** The newest picture is on this many boards more than the samples', one with a long name. */
const usedOn =
  (count: number) =>
  async (client: CoreClient): Promise<void> => {
    const { rows } = await client.call("items.query", { sort: "newest", limit: 3 });
    const itemIds = rows.map((r) => r[0]);
    for (let i = 0; i < count; i++) {
      const name = i === 1 ? LONG : `${NAMES[i % NAMES.length]} ${i + 1}`;
      await client.call("boards.create", { name, itemIds });
    }
  };
/** The library with a picture that is on three boards, and with one that is on twenty. */
export const UsedInThree: Story = { args: { boards: "none", prepare: usedOn(3) } };
export const UsedInTwenty: Story = { args: { boards: "none", prepare: usedOn(20) } };
/** The boards an item is on, in its Inspector: three of them named, the rest behind their count. */
export const UsedIn: Story = {
  args: { boards: "none", prepare: usedOn(4), item: true },
  tags: ["!no-snap", "snap-wide"],
};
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
