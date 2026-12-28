// Folders coming in: the panel that asks, the line at the window's foot, and the names behind it, on
// a mock core that is told what lies in the folders. The folders are given as the Mac's picker gives
// them; no panel of the system opens.
import type {
  Item,
  ItemID,
  ItemsGetResult,
  ItemsQueryResult,
  Move,
  ResponseEnvelope,
} from "@squurl/api/types";
import { App, type HostFiles, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MOCK_GIVEN, type MockFile, MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hooks: the library, and what the picker for folders answers next. */
    __bringIn?: {
      library: MockLibrary;
      client: CoreClient;
      give(names: string[]): void;
      /** Another client of the same library: the extension, say. */
      other(): CoreClient;
    };
  }
}

/** `n` files under a folder, a day apart from 2016 on. */
const files = (folder: string, n: number, more: Partial<MockFile> = {}, ext = "jpg"): MockFile[] =>
  Array.from({ length: n }, (_, i) => ({
    path: `${folder}/${String(i + 1).padStart(4, "0")}.${ext}`,
    at: new Date(Date.UTC(2016, 2, 12) + (i % 3650) * 86_400_000).toISOString(),
    size: 2_600_000,
    ...more,
  }));

const YEARS = [
  "Packaging",
  "Posters",
  "Interiors",
  "Type",
  "Color",
  "Ceramics",
  "Maps",
  "Textiles",
];
const INSPIRATION: MockFile[] = [
  ...YEARS.flatMap((name, i) => files(`Inspiration/${name}`, 260 - i * 14)),
  ...files("Inspiration/Interiors/Lamps", 180),
  ...files("Inspiration/Interiors/Chairs", 142),
  ...files("Inspiration/Motion", 32, { size: 14_000_000 }, "mp4"),
  ...files("Inspiration", 6),
];
const LEFT: MockFile[] = [
  ...files("Inspiration", 31, {}, "sketch"),
  ...files("Inspiration/Old", 12, { cloud: true }),
];

interface Named {
  name: string;
  folder: string;
}

interface Scene {
  /** What lies on the disk. */
  disk?: readonly MockFile[];
  /** The folders the picker answers with as the story opens. */
  give?: readonly string[];
  /** Changes the counted move before the panel shows it. */
  patch?: () => Partial<Move>;
  /** What the core answers to a look, and it goes on counting. */
  looking?: Move;
  /** The move as the core has it, for the line; each after the one before. */
  moves?: readonly Move[];
  there?: readonly Named[];
  failed?: readonly Named[];
  /** The library is empty. */
  empty?: boolean;
  /** Selects the first cards. */
  select?: number;
  /** Presses this in the line once it shows. */
  press?: string;
  /** The folders come in as they do from a disk: a part of 100 at a time, and previews after them. */
  film?: boolean;
  /** The core does not take it back: one of its pictures was changed since. */
  refuseUndo?: boolean;
}

const PICTURES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
const works = museum.items.map((w) => ({ file: w.file, shape: w.width / w.height }));

/** A work of nearly the item's shape for each picture that came in, the same each time. */
function workFor(item: Item): string {
  let hash = 0;
  for (const c of item.fileName ?? item.id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  const shape = item.width / item.height;
  const near = works
    .map((w) => ({ w, off: Math.abs(Math.log(w.shape / shape)) }))
    .sort((a, b) => a.off - b.off)
    .slice(0, 24);
  return near[hash % near.length]?.w.file ?? works[0]?.file ?? "";
}
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const work = item.sourceUrl === undefined ? undefined : PICTURES.get(item.sourceUrl);
  if (work) return samplePicture(work, use, size);
  if (item.mime === "application/pdf" || !item.width) return storyMediaUrl(item, use, size);
  return samplePicture(workFor(item), use, size);
};

const settled = () => !document.querySelector("[data-settling]:not([data-story-driving])");
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const v = get();
    if (v) return v;
    await frame();
  }
}

/** What the Mac app answers for a preview that is not made: an address with nothing behind it. */
const NOT_YET = "./no-thumbnail-yet.webp";

/** Between two parts, and pictures whose previews are made in a second: as measured on 20,000 files. */
const PART_MS = 190;
const PREVIEWS = 150;

/**
 * Goes on with a move at the pace of a real one. Says whether an item's preview is made: they come
 * after the files, the newest first.
 */
function filming(library: MockLibrary): (item: Pick<Item, "id">) => boolean {
  const waiting: ItemID[] = [];
  const late = new Set<ItemID>();
  library.connect().subscribe((e) => {
    if (e.event !== "changes" || !e.entities.includes("item")) return;
    if (!library.moves.held) return;
    for (const id of e.itemIds) {
      if (!library.tables.item.has(id) || late.has(id)) continue;
      late.add(id);
      waiting.push(id);
    }
  });
  let part = performance.now();
  let made = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (now - part >= PART_MS) {
      part = now;
      library.moves.step();
    }
    if (now - made < 250) return;
    const some = waiting.splice(0, Math.round(((now - made) / 1000) * PREVIEWS));
    made = now;
    for (const id of some) late.delete(id);
    if (some.length > 0) library.mediaReady(some, ["thumbnail"]);
  }, 30);
  return (item) => !late.has(item.id);
}

/** The core knows no color of a picture before its preview is made; the mock has it from the start. */
function withoutPreviews(
  answer: ResponseEnvelope,
  made: (item: Pick<Item, "id">) => boolean,
): ResponseEnvelope {
  if (answer.status !== "ok") return answer;
  const result = structuredClone(answer.result) as Partial<ItemsGetResult & ItemsQueryResult>;
  for (const item of result.items ?? []) {
    if (made(item)) continue;
    delete item.color;
    delete item.palette;
  }
  for (const row of result.rows ?? []) if (!made({ id: row[0] })) row[3] = null;
  return { ...answer, result };
}

function makeEnv(scene: Scene) {
  const library = scene.empty
    ? new MockLibrary({ items: 0, seed: 3 })
    : new MockLibrary({ library: museum, name: "Library" });
  library.give(scene.disk ?? []);
  library.moves.held = true;
  const made = scene.film ? filming(library) : null;
  const core = inProcessTransport(library.connect());
  const client = createCoreClient({
    ...core,
    send: async (request) => {
      const { command, id } = request;
      if (scene.looking && command === "moves.look") {
        library.moves.set(scene.looking);
        return { id, status: "ok", result: { move: scene.looking } };
      }
      if (made && (command === "items.get" || command === "items.query"))
        return withoutPreviews(await core.send(request), made);
      if (!scene.refuseUndo || command !== "history.undo") return core.send(request);
      const [itemId = ""] = library.tables.item.keys();
      const details = { reason: "changed_since", itemId };
      return { id, status: "error", error: { code: "CONFLICT", message: "changed", details } };
    },
  });
  let names = scene.give ?? [];
  const given = async (): Promise<HostFiles> => {
    const paths = names.map((name) => (name.startsWith("/") ? name : `${MOCK_GIVEN}/${name}`));
    return { paths, folders: paths };
  };
  window.__bringIn = {
    library,
    client,
    give: (next) => {
      names = next;
    },
    other: () =>
      createCoreClient(
        inProcessTransport(library.connect({ kind: "extension", name: "The extension" })),
      ),
  };
  const host: HostServices = {
    mediaUrl: made
      ? (item, use, size) => (made(item) ? mediaUrl(item, use, size) : NOT_YET)
      : mediaUrl,
    intake: {
      drop: given,
      paste: async () => ({ paths: [] }),
      choose: given,
      chooseFolders: given,
      opened: async () => (names.length > 0 ? given() : { paths: [] }),
      onOpened: () => () => {},
    },
    sampleLibrary: () => ({
      client: createCoreClient(
        inProcessTransport(new MockLibrary({ library: museum, name: "Sample library" }).connect()),
      ),
      mediaUrl,
      close: () => {},
    }),
  };
  const { patch } = scene;
  if (patch) {
    const patched = new Set<string>();
    library.connect().subscribe((e) => {
      if (e.event !== "move.changed" || e.move?.state !== "ready" || patched.has(e.moveId)) return;
      patched.add(e.moveId);
      library.moves.set({ ...e.move, ...patch() });
    });
  }
  return { client, host: storyHost(host), library };
}

/** Shows the scene's moves, one after another, and does what a person then does. */
async function play(scene: Scene, library: MockLibrary): Promise<void> {
  await until(() => document.querySelector(".sq-shell") && settled());
  if (scene.moves) {
    const ids = [...library.tables.item.keys()] as ItemID[];
    const there = (scene.there ?? []).map((f, i) => ({
      ...f,
      itemId: ids[i % ids.length] as ItemID,
    }));
    const failed = [...(scene.failed ?? [])];
    for (const move of scene.moves) {
      library.moves.set(move, { there, failed });
      await frame();
      await frame();
    }
    await until(() => document.querySelector(".sq-move-line[data-open]"));
  } else if (scene.give)
    await until(() =>
      document.querySelector(scene.looking ? ".sq-move-line[data-open]" : ".sq-dialog"),
    );
  if (scene.select) {
    const ctl = await until(() => window.__squurlShell?.grid?.controller);
    ctl.setSelection(ctl.selection.union(ctl.rows.rows.slice(0, scene.select).map((r) => r[0])));
  }
  const { press } = scene;
  if (press) {
    const button = await until(() =>
      [...document.querySelectorAll<HTMLElement>(".sq-move-line button")].find((b) =>
        b.textContent?.includes(press),
      ),
    );
    button.click();
    await until(() =>
      document.querySelector(scene.refuseUndo ? ".sq-move-more" : ".sq-move-names-list"),
    );
  }
  await frame();
}

function BringInStory(scene: Scene): ReactElement {
  const [env] = useState(() => makeEnv(scene));
  const [driving, setDriving] = useState(true);
  useEffect(() => {
    void play(scene, env.library).then(() => setDriving(false));
  }, [scene, env]);
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Bring in folders",
  component: BringInStory,
  parameters: { layout: "fullscreen" },
  // Real photographs would add large baselines to git; the interaction tests prove these states.
  tags: ["no-snap"],
} satisfies Meta<typeof BringInStory>;
type Story = StoryObj<typeof BringInStory>;

// --------------------------------------------------------------- the panel

export const Asks: Story = { args: { disk: [...INSPIRATION, ...LEFT], give: ["Inspiration"] } };
export const AsksPlain: Story = { args: { disk: files("Lamps", 86), give: ["Lamps"] } };
export const AsksOfTwo: Story = {
  args: { disk: [...files("Posters", 212), ...files("Type", 98)], give: ["Posters", "Type"] },
};
export const AsksOfSeveral: Story = {
  args: {
    disk: [
      ...files("Posters", 212),
      ...files("Type", 98),
      ...files("Site Photos", 640),
      ...files("Receipts 2019", 4, {}, "pdf"),
    ],
    give: ["Posters", "Type", "Site Photos", "Receipts 2019"],
  },
};
const LONG =
  "Client work, archived references and everything from the studio move in March 2019 (final) (2)";
export const AsksLongName: Story = { args: { disk: files(LONG, 1204), give: [LONG] } };
/** Folders four deep, some of which only hold others, on a disk where a copy takes no room. */
export const AsksDeep: Story = {
  args: {
    disk: [
      ...files("Harbor/Logos", 640),
      ...files("Harbor/Logos/Old/2019", 212),
      ...files("Harbor/Signs/Quay/North/Final", 486),
    ],
    give: ["Harbor"],
    patch: () => ({ room: { needed: 2_130_000_000, free: 9_000_000_000 } }),
  },
};
export const AsksOneFile: Story = { args: { disk: files("New Folder", 1), give: ["New Folder"] } };
export const AsksTwentyThousand: Story = {
  args: {
    disk: files("Ten Years", 40),
    give: ["Ten Years"],
    patch: () => ({
      found: { images: 19_214, videos: 742, pdfs: 44, folders: 312, bytes: 84_200_000_000 },
      leftOut: {
        other: 2_106,
        cloud: 1_480,
        cloudFolders: 0,
        links: 14,
        packages: 3,
        unreadable: 5,
      },
    }),
  },
};
export const NothingUsable: Story = {
  args: { disk: files("Invoices", 214, {}, "docx"), give: ["Invoices"] },
};
export const OnlyInCloud: Story = {
  args: { disk: files("Moodboards", 340, { cloud: true }), give: ["Moodboards"] },
};
export const NoRoom: Story = {
  args: {
    disk: INSPIRATION,
    give: ["Inspiration"],
    patch: () => ({ room: { needed: 8_200_000_000, free: 3_100_000_000 }, blocked: "no_room" }),
  },
};
export const TooMany: Story = {
  args: {
    disk: files("Archive", 3),
    give: ["Archive"],
    patch: () => ({ blocked: "too_many_files" }),
  },
};
// ------------------------------------------------------- an Eagle library

interface EagleItem {
  folders?: string[];
  tags?: string[];
  annotation?: string;
  star?: number;
  isDeleted?: boolean;
  comments?: object[];
}

/** An Eagle library as it lies on a disk, after Eagle's public description of its data. */
function eagle(name: string, items: readonly EagleItem[], more: object = {}): MockFile[] {
  const folders = ["Posters", "Chairs", "Interiors"].map((folder) => ({
    id: folder,
    name: folder,
    children: [],
  }));
  const at = `${name}.library`;
  return [
    {
      path: `${at}/metadata.json`,
      text: JSON.stringify({
        folders: [...folders, { id: "Private", name: "Private", password: "x", children: [] }],
        ...more,
      }),
    },
    ...items.flatMap((item, i): MockFile[] => {
      const id = `K${String(i).padStart(4, "0")}`;
      const file = `${i + 1}`;
      return [
        {
          path: `${at}/images/${id}.info/metadata.json`,
          text: JSON.stringify({
            id,
            name: file,
            ext: "jpg",
            modificationTime: Date.UTC(2019, 2, 12) + i * 86_400_000,
            ...item,
          }),
        },
        { path: `${at}/images/${id}.info/${file}.jpg`, size: 2_600_000 },
      ];
    }),
  ];
}
const EAGLE: readonly EagleItem[] = [
  { folders: ["Posters"], tags: ["swiss"], annotation: "Seen in Basel.", star: 5 },
  { folders: ["Posters", "Interiors"], tags: ["swiss", "grid"], star: 4 },
  { folders: ["Chairs"], tags: ["seating"], star: 5 },
  { folders: ["Chairs"], isDeleted: true },
  { folders: ["Private"], tags: ["secret"] },
  { comments: [{ id: "c", x: 1, y: 1, width: 4, height: 4, annotation: "This corner" }] },
];
const SMART = { smartFolders: [{ id: "S", name: "Red", conditions: [] }] };
const left = (over: Partial<Move["leftOut"]> = {}): Move["leftOut"] => ({
  other: 0,
  cloud: 0,
  cloudFolders: 0,
  links: 0,
  packages: 0,
  unreadable: 0,
  trashed: 0,
  locked: 0,
  ...over,
});
/** The panel for a library that counts as `over` says. */
const counted = (name: string, over: Partial<Move>): Scene => ({
  disk: eagle(name, EAGLE),
  give: [`${name}.library`],
  patch: () => ({ leftOut: left(), noPlace: { stars: 0, comments: 0, smartFolders: 0 }, ...over }),
});
const YEARS_IN_EAGLE: Partial<Move> = {
  found: {
    images: 8_126,
    videos: 286,
    pdfs: 0,
    folders: 63,
    bytes: 31_000_000_000,
    tagged: 6_940,
    noted: 412,
  },
  leftOut: left({ trashed: 120, locked: 85, other: 41 }),
  noPlace: { stars: 1_204, comments: 37, smartFolders: 6 },
};

export const EagleAsks: Story = { args: counted("Work", YEARS_IN_EAGLE) };
export const EagleAsksPlain: Story = {
  args: counted("Work", {
    found: {
      images: 640,
      videos: 0,
      pdfs: 0,
      folders: 9,
      bytes: 1_900_000_000,
      tagged: 212,
      noted: 0,
    },
  }),
};
export const EagleAsksStarsOnly: Story = {
  args: counted("Work", {
    ...YEARS_IN_EAGLE,
    leftOut: left(),
    noPlace: { stars: 18, comments: 0, smartFolders: 0 },
  }),
};
export const EagleAsksOneOfEach: Story = {
  args: counted("Tiny", {
    found: { images: 1, videos: 0, pdfs: 0, folders: 1, bytes: 2_400_000, tagged: 1, noted: 1 },
    leftOut: left({ trashed: 1, locked: 1, other: 1, cloud: 1, unreadable: 1 }),
    noPlace: { stars: 1, comments: 1, smartFolders: 1 },
  }),
};
export const EagleAsksWithoutFolders: Story = {
  args: counted("Loose", {
    found: {
      images: 74,
      videos: 3,
      pdfs: 2,
      folders: 0,
      bytes: 480_000_000,
      tagged: 0,
      noted: 0,
    },
  }),
};
export const EagleAsksLongName: Story = { args: counted(LONG, YEARS_IN_EAGLE) };
/** Just under what comes in at once, and with everything that can stay out. */
export const EagleAsksMost: Story = {
  args: counted("Everything since 2009", {
    found: {
      images: 91_206,
      videos: 6_114,
      pdfs: 2_480,
      folders: 1_312,
      bytes: 684_000_000_000,
      tagged: 88_000,
      noted: 9_100,
    },
    leftOut: left({
      trashed: 12_408,
      locked: 3_077,
      other: 5_190,
      cloud: 2_204,
      unreadable: 118,
    }),
    noPlace: { stars: 40_118, comments: 2_902, smartFolders: 88 },
  }),
};
export const EagleTooMany: Story = {
  args: counted("Archive", { blocked: "too_many_files" }),
};
export const EagleDamaged: Story = {
  args: {
    disk: eagle("Work", EAGLE).map((f, i) => (i === 0 ? { ...f, text: "" } : f)),
    give: ["Work.library"],
  },
};
export const EagleInCloud: Story = {
  args: {
    disk: eagle("Work", EAGLE).map((f, i) => (i === 0 ? { ...f, cloud: true } : f)),
    give: ["Work.library"],
  },
};
export const EagleNothing: Story = {
  args: {
    disk: eagle(
      "Old",
      EAGLE.map((item, i) => (i % 2 ? { ...item, isDeleted: true } : { folders: ["Private"] })),
    ),
    give: ["Old.library"],
  },
};
export const EagleBesideFolders: Story = {
  args: {
    disk: [...eagle("Work", EAGLE), ...files("Posters", 12)],
    give: ["Work.library", "Posters"],
  },
};
/** A small one, whole on the mock's disk: Bring In does what it says. */
export const EagleArriving: Story = {
  args: { film: true, disk: eagle("Work", EAGLE, SMART), give: ["Work.library"] },
};

export const HomeFolder: Story = { args: { disk: files("a", 1), give: ["/Users/you"] } };

// ---------------------------------------------------------------- the line

const counts = (total: number, done: number, there = 0, failed = 0) => ({
  total,
  done,
  added: done - there - failed,
  there,
  failed,
});
const move = (over: Partial<Move> = {}): Move =>
  ({
    id: "mov_01JZZZZZZZZZZZZZZZZZZZZZZZ",
    state: "moving",
    names: ["Inspiration"],
    given: 1,
    found: { images: 2_386, videos: 32, pdfs: 0, folders: 14, bytes: 6_200_000_000 },
    leftOut: { other: 31, cloud: 12, cloudFolders: 0, links: 0, packages: 0, unreadable: 0 },
    room: { needed: 8_200_000_000, free: 400_000_000_000 },
    progress: counts(2_418, 1_204),
    batchId: "bat_01JZZZZZZZZZZZZZZZZZZZZZZZ",
    startedAt: "2026-11-14T10:00:00.000Z",
    ...over,
  }) as Move;
const ended = (over: Partial<Move> = {}): Move =>
  move({
    state: "ended",
    end: "done",
    endedAt: "2026-11-14T10:00:40.000Z",
    progress: counts(2_418, 2_418),
    ...over,
  });
const NAMES: readonly Named[] = [
  { name: "teal chair, side.jpg", folder: "Chairs" },
  { name: "IMG_2041.HEIC", folder: "Site Photos" },
  {
    name: "Screenshot 2019-03-12 at 09.41.22 with a very long name that goes on.png",
    folder: "Interiors",
  },
  { name: "poster_final_FINAL_v3.jpg", folder: "Posters" },
];
const names = (n: number): Named[] =>
  Array.from({ length: n }, (_, i) => NAMES[i % NAMES.length] as Named);

export const Looking: Story = {
  args: {
    give: ["Inspiration"],
    looking: move({
      state: "looking",
      found: { images: 1_204, videos: 0, pdfs: 0, folders: 6, bytes: 3_100_000_000 },
      progress: counts(0, 0),
    }),
  },
};
export const ComingIn: Story = { args: { moves: [move()] } };
export const ComingInLongName: Story = {
  args: { moves: [move({ names: [LONG], progress: counts(20_000, 11_804) })] },
};
export const ComingInWhileSelecting: Story = { args: { moves: [move()], select: 3 } };
export const Ended: Story = { args: { moves: [move(), ended()] } };
const mixed = {
  moves: [move(), ended({ progress: counts(2_418, 2_418, 31, 2) })],
  there: names(31),
  failed: names(2),
};
export const EndedWithNames: Story = { args: mixed };
export const NamesThere: Story = { args: { ...mixed, press: "were there already" } };
export const NamesFailed: Story = { args: { ...mixed, press: "could not be read" } };
export const AllThere: Story = {
  args: { moves: [move(), ended({ progress: counts(86, 86, 86) })], there: names(86) },
};
export const Stopped: Story = {
  args: { moves: [move(), ended({ end: "stopped", progress: counts(2_418, 1_204) })] },
};
export const DiskFull: Story = {
  args: { moves: [move(), ended({ end: "no_room", progress: counts(2_418, 1_204) })] },
};
export const CutShort: Story = { args: { moves: [move({ state: "cut_short" })] } };
const back = (done: number, stayed = 0) => ({ total: 2_418, done, stayed });
const goingBack = move({ state: "taking_back", progress: counts(2_418, 2_418), back: back(1_204) });
export const TakingBack: Story = { args: { moves: [goingBack] } };
export const TakenBack: Story = {
  args: { moves: [goingBack, ended({ end: "taken_back", back: back(2_418) })] },
};
export const TakenBackButThree: Story = {
  args: { moves: [goingBack, ended({ end: "taken_back", back: back(2_418, 3) })] },
};
export const NotTakenBack: Story = {
  args: { moves: [move(), ended()], press: "Undo", refuseUndo: true },
};

const work = { ...YEARS_IN_EAGLE, from: "eagle", names: ["Work"] } satisfies Partial<Move>;
export const EagleComingIn: Story = {
  args: { moves: [move({ ...work, progress: counts(8_412, 1_204) })] },
};
/** Four were hidden in Eagle after the panel had counted them. */
export const EagleEndedWithFour: Story = {
  args: {
    moves: [
      move({ ...work, progress: counts(8_412, 1_204) }),
      ended({ ...work, progress: counts(8_408, 8_408, 31) }),
    ],
    there: names(31),
  },
};
export const EagleGone: Story = {
  args: {
    moves: [
      move({ ...work, progress: counts(8_412, 1_204) }),
      ended({ ...work, end: "folder_gone", progress: counts(8_412, 1_204) }),
    ],
  },
};
export const EagleTakenBack: Story = {
  args: {
    moves: [
      move({ ...work, state: "taking_back", progress: counts(8_412, 8_412), back: back(1_204) }),
      ended({ ...work, end: "taken_back", back: back(2_418) }),
    ],
  },
};

// ------------------------------------------------------------- the first page

export const EmptyLibrary: Story = { args: { empty: true } };

// ------------------------------------------------------------ to be watched

/** 2,000 pictures of ten years come in once Bring In is pressed, over a library that has some. */
export const Arriving: Story = {
  args: { film: true, disk: INSPIRATION, give: ["Inspiration"] },
};
/** The same into an empty library. */
export const ArrivingFirst: Story = {
  args: { film: true, empty: true, disk: INSPIRATION, give: ["Inspiration"] },
};
