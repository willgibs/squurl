import type { AddInput, CollectionID, ItemID } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";
import { leavable } from "./leavable.ts";
import { storyAgent } from "./storyAgent.ts";

declare global {
  interface Window {
    /** Test hooks: the story's mock library, and a command the next calls of are refused. */
    __inspectorMock?: {
      library: MockLibrary;
      /** Another client of the same library (an agent, another window). */
      other: CoreClient;
      /** The item the story opens. */
      id: ItemID | null;
      /** The pictures whose text the story gives (the item it opens, and `second`). */
      textIds: ItemID[];
      refuse: string | null;
      /** A command whose calls wait until `release()` (a slow core). */
      hold: string | null;
      release(): void;
      calls: string[];
      /** The story host's stored preferences (memory only), as the app wrote them. */
      preferences?: { readonly initial: Readonly<Record<string, string>> };
    };
  }
}

/**
 * The poster the stories open, drawn from the five colors its strip shows (`BOARD`). Without a file the
 * engine draws a gray frame of its own there, cut off at the rounded corners.
 */
function poster(): string {
  const [blue, orange, cream, navy, sand] = BOARD.map((c) => `#${c.toString(16).padStart(6, "0")}`);
  const words = (y: number, size: number, text: string) =>
    `<text x="120" y="${y}" font-size="${size}">${text}</text>`;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="2000" viewBox="0 0 1600 2000">
      <rect width="1600" height="2000" fill="${blue}"/>
      <path d="M1600 560A800 800 0 0 0 800 1360H1600Z" fill="${orange}"/>
      <path d="M0 1360H800A800 800 0 0 1 0 2000Z" fill="${cream}"/>
      <rect x="800" y="1360" width="800" height="640" fill="${navy}"/>
      <path d="M800 2000A400 400 0 0 1 1600 2000Z" fill="${sand}"/>
      <g fill="${cream}" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-weight="700">
        ${words(300, 220, "Harbor")}${words(520, 220, "Festival")}${words(640, 64, "June 12–14")}
      </g>
    </svg>`,
  )}`;
}

const plainHost: HostServices = {
  mediaUrl: (item, use, size) =>
    item.mime === "image/png" ? poster() : storyMediaUrl(item, use, size),
};

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
/** Another picture (4 by 2 px), so the mock, which keeps one item per content, adds a second. */
const PNG_OTHER =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==";
const PAGE = "https://journal.example.org/2026/11/notes-on-poster-type";
const NOTE = "Reuse the quarter-circle rhythm for the spring identity grid.";
const WRITING = `${NOTE.slice(0, -1)}: 64 px modules, the circle always cut by the column edge.

Ask the printer whether the cobalt can be matched on uncoated stock, the reprint looks flatter than the 1957 original, especially in the large field behind the circle. Compare with the two scans in Swiss before deciding.

Also`;
const LONG_TAGS = [
  "poster",
  "type",
  "blue",
  "swiss style",
  "grid",
  "quarter circles",
  "1957",
  "offset print",
  "cobalt",
  "vermilion",
  "cream",
  "exhibition",
  "museum",
  "reprint",
  "geometric",
  "kunstgewerbe",
  "zürich",
  "sans serif",
  "two color",
  "à revoir",
  "spring identity",
  "reference",
  ...Array.from({ length: 38 }, (_, i) => `study ${i + 1}`),
];

type Kind = "image" | "bare" | "link" | "video" | "long" | "plain" | "hostile" | "hostileFile";

// Hostile text for the tests (no pictures): direction overrides and isolates, invisible and
// control characters, look-alikes, markup, 5,000 characters and addresses that do not parse.
const RLO = "\u202E";
const HOSTILE = `${RLO}gnp.exe\u2066<b>bold</b>\u200B\u0000\u0007\u001B[31m pоster `;
const HOSTILE_TAGS = [
  `${RLO}evil`,
  "pоster",
  "<img src=x onerror=alert(1)>",
  "a\u200Bb\u0007c",
  "x".repeat(100),
];
const HOSTILE_COLLECTION = `${RLO}<b>Swiss</b>\u200B ${"y".repeat(150)}`;
type Show =
  | "maker"
  | "inspector"
  | "tags"
  | "collections"
  | "note"
  | "swatch"
  | "swatchMenu"
  | "textOpen";

interface Setup {
  item: Kind;
  show: Show;
  /** A host that can show the file in Finder (the Mac app), faked. */
  host?: boolean;
  /** The picture's palette, largest share first, in place of the mock's own rule (board 3's). */
  palette?: readonly number[];
  /** The picture stays unread (pending) until a test calls `library.finishAnalysis()`. */
  pending?: boolean;
  /** The text read in the picture (round 12, board 2), in place of the mock's own reading. */
  text?: { text: string; languages?: string[] };
  /** The line said once over the text was closed before (the stored preference). */
  seen?: boolean;
  /** The picture's title, in place of "Harbor Festival poster". */
  title?: string;
  /** Who made it. */
  maker?: string;
  /** A tag an agent adds to the picture. */
  agentTag?: string;
  /** What an agent says the picture shows; `own`: what the person made of it. */
  described?: { words: string; own?: string };
  /** A second picture with the same text, after the first in the grid (J or → reaches it). */
  second?: boolean;
}

// Board 2's text (round 12) and its longer and shorter forms, all invented for Squurl.
const SEVEN = [
  "HARBOR FESTIVAL",
  "June 12–14",
  "North Quay, Pier 4",
  "Live music, a night market and the boat parade at dusk.",
  "Free entry before 6 pm",
  "SUMMER 2026",
  "harborfestival.example",
];
const TEXT_THREE = SEVEN.slice(0, 3).join("\n");
const TEXT_SEVEN = SEVEN.join("\n");
const TEXT_TWELVE = [
  ...SEVEN.slice(0, 6),
  "Stage one: brass bands from noon",
  "Stage two: folk and fiddle after dark",
  "Food stalls along the harbor wall",
  "Ferries every half hour from the old town",
  "Bring a lantern for the parade",
  "harborfestival.example",
].join("\n");
const NIGHT_MARKET = "夜市\nNIGHT MARKET\nFridays, 6 pm to midnight\n毎週金曜日 午後6時から";
// Text from outside at its worst: markup, a script, addresses, Markdown, direction controls,
// right-to-left lines, invisible characters, look-alikes, one 5,000 character word, and lines
// enough to reach the contract's 20,000 code points.
const HOSTILE_TEXT = Array.from(
  [
    "<b>bold</b> <script>alert(1)</script>",
    "javascript:alert(1)",
    "https://example.com/login",
    "**Markdown** [link](https://example.com)",
    "\u202Egnp.exe\u202C \u2066isolated\u2069 \u200Bhidden\u200D",
    "مرحبا بالعالم",
    "שלום עולם",
    "\u0415\u0445\u0430mple with look-alikes",
    "W".repeat(5_000),
    ...Array.from({ length: 600 }, (_, i) => `Line ${i} of the small print`),
  ].join("\n"),
)
  .slice(0, 20_000)
  .join("");

// Board 3's five colors, and a sixth from the same poster.
const BOARD = [0x2e3fa8, 0xf05a28, 0xede6d8, 0x1f2a44, 0xd9c7a3];
const SIX = [...BOARD, 0x8fa39a];
const SHARES = [300, 220, 170, 140, 100, 70];

const image = (extra: Partial<AddInput> = {}): AddInput =>
  ({
    kind: "data",
    mime: "image/png",
    base64: PNG,
    title: "Harbor Festival poster",
    sourceUrl: PAGE,
    sourceTitle: "Notes on poster type",
    note: NOTE,
    ...extra,
  }) as AddInput;

const MAIN: Record<Kind, AddInput> = {
  image: image(),
  bare: image({ note: undefined } as Partial<AddInput>),
  video: image({ title: "Harbor Festival trailer" }),
  plain: image({ sourceUrl: undefined, sourceTitle: undefined } as Partial<AddInput>),
  long: image({
    title: "Plakat für die Ausstellung „Form“, Zürich 1957 (reprint)",
    note: `${WRITING}\n\n${"Notes on the grid, the color and the stock. ".repeat(600)}`.slice(
      0,
      20000,
    ),
  }),
  hostile: { kind: "url", url: "https://example.com/a", title: "x" },
  hostileFile: image({ title: "x" }),
  link: {
    kind: "url",
    url: "https://studio.example.com/work/harbor-festival-posters",
    title: "Harbor Festival posters",
    sourceUrl: PAGE,
    sourceTitle: "Notes on poster type",
    note: NOTE,
  },
};

/** The file each item is, as an import would give it (the 2 px sample stands in for it). */
const FILE: Record<Kind, Record<string, unknown>> = {
  image: { width: 1600, height: 2000, byteSize: 2_100_000, fileName: "harbor-poster-final.png" },
  bare: { width: 1600, height: 2000, byteSize: 2_100_000, fileName: "harbor-poster-final.png" },
  plain: { width: 1600, height: 2000, byteSize: 2_100_000, fileName: "harbor-poster-final.png" },
  long: {
    width: 1600,
    height: 2000,
    byteSize: 2_100_000,
    fileName: `plakat-${"ausstellung-form-zuerich-1957-".repeat(8)}`.slice(0, 251).concat(".png"),
  },
  video: {
    kind: "video",
    mime: "video/mp4",
    width: 1920,
    height: 1080,
    duration: 12.4,
    byteSize: 48_400_000,
    fileName: "harbor-festival-trailer.mp4",
  },
  link: {},
  hostile: {
    title: `${HOSTILE}${"t".repeat(5000)}`,
    note: `${HOSTILE}${"n".repeat(5000)}`,
    url: `https://exa${RLO}mple.com/<b>${"p/".repeat(2500)}%E2%80%AE`,
    sourceUrl: `http://[::1${RLO}<b>/found`,
    sourceTitle: `${HOSTILE}${"s".repeat(5000)}`,
    fileName: `${HOSTILE}${"f".repeat(5000)}.png`,
    mime: `image/${RLO}<b>`,
  },
  hostileFile: {
    title: `${HOSTILE}${"t".repeat(5000)}`,
    note: `${HOSTILE}${"n".repeat(5000)}`,
    sourceUrl: `javascript:alert(1)//${HOSTILE}`,
    sourceTitle: "",
    fileName: `${HOSTILE}${"f".repeat(250)}.png`,
    width: 1600,
    height: 2000,
  },
};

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

const card = () => document.querySelector<HTMLElement>(".sq-grid [role='option']");

/** Types into a React field the way a person does (the value setter, then an input event). */
function type(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto = Object.getPrototypeOf(field) as object;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

async function drive({ show, text, pending }: Setup): Promise<void> {
  await until(settled);
  const c = await until(card);
  await until(() => window.__squurlShell?.grid?.controller.record(0));
  c.focus();
  c.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  const panel = await until(() => document.querySelector<HTMLElement>(".sq-shell-inspector"));
  await until(() => panel.querySelector(".sq-shell-details"));
  if (text && !pending) await until(() => panel.querySelector(".sq-shell-image-text"));
  if (show === "tags") {
    panel.querySelector<HTMLElement>("[aria-label='Add a Tag']")?.click();
    const field = await until(() => panel.querySelector<HTMLInputElement>("input[role=combobox]"));
    field.focus();
    type(field, "pos");
    await until(() => panel.querySelector("[role=listbox]"));
  } else if (show === "collections") {
    panel.querySelector<HTMLElement>("[aria-label='Add to a Collection']")?.click();
    await until(() => panel.querySelector("[role=listbox]"));
  } else if (show === "note") {
    const note = await until(() =>
      panel.querySelector<HTMLTextAreaElement>("textarea[placeholder='Add a note']"),
    );
    const body = panel.querySelector<HTMLElement>(".sq-shell-inspector-body");
    note.focus();
    type(note, WRITING);
    await frame();
    if (body) body.scrollTop = note.offsetTop - 140;
  } else if (show === "textOpen") {
    const more = await until(() =>
      Array.from(panel.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
        b.textContent?.startsWith("Show All"),
      ),
    );
    more.click();
  } else if (show === "maker") {
    panel.querySelector<HTMLElement>("[data-edit='maker'], [data-offer='maker']")?.click();
    await until(() => panel.querySelector(".sq-inspector-maker textarea"));
  } else if (show === "swatch") {
    // Focused as by keyboard: nothing in the story has used the pointer.
    const swatch = await until(() =>
      panel.querySelector<HTMLElement>(".sq-inspector-strip button"),
    );
    swatch.focus();
  } else if (show === "swatchMenu") {
    // A swatch's menu, as by a right-click: Copy and "Show Items of This Color" (round 14).
    const swatch = await until(() =>
      panel.querySelector<HTMLElement>(".sq-inspector-strip button"),
    );
    // The panel has finished coming in, so the menu opens at the same place every time.
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
    await new Promise((r) => requestAnimationFrame(r));
    const r = swatch.getBoundingClientRect();
    swatch.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: r.x + 20,
        clientY: r.y + 20,
      }),
    );
    await until(() => document.querySelector("[role='menu']"));
    // The menu's opening transition ends before the picture is taken.
    await new Promise((r) => requestAnimationFrame(r));
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
  }
}

async function seed(client: CoreClient, kind: Kind, setup: Setup): Promise<ItemID> {
  // Other saves give the tags their counts (round 10 draws postcard 3, post-war 7, positive space 2).
  const others = await client.call("items.add", {
    inputs: Array.from({ length: 7 }, (_, i) => ({ kind: "note", text: `Sample note ${i + 1}` })),
  });
  const otherIds = others.outcomes.flatMap((r) => ("id" in r ? [r.id] : []));
  for (const [name, n] of [
    ["post-war", 7],
    ["postcard", 3],
    ["positive space", 2],
  ] as const) {
    await client.call("tags.add", { name, itemIds: otherIds.slice(0, n) });
  }
  if (setup.second) {
    // Added first, so it sits after the opened picture in the grid.
    const other = await client.call("items.add", {
      inputs: [image({ title: "Harbor Festival flyer", base64: PNG_OTHER } as Partial<AddInput>)],
    });
    const o = other.outcomes[0];
    if (o && "id" in o) window.__inspectorMock?.textIds.push(o.id);
  }
  const main = {
    ...MAIN[kind],
    ...(setup.title ? { title: setup.title } : {}),
    ...(setup.maker ? { author: setup.maker } : {}),
  } as AddInput;
  const added = await client.call("items.add", { inputs: [main] });
  const first = added.outcomes[0];
  const id = (first && "id" in first ? first.id : "") as ItemID;
  window.__inspectorMock?.textIds.push(id);
  const hostile = kind === "hostile" || kind === "hostileFile";
  for (const name of kind === "long"
    ? LONG_TAGS
    : hostile
      ? HOSTILE_TAGS
      : kind === "bare"
        ? []
        : ["poster", "type", "blue"]) {
    await client.call("tags.add", { name, itemIds: [id] });
  }
  // The collections round 10 draws, with its colors (the sample library has none without items).
  const made: Record<string, CollectionID> = {};
  for (const [name, color] of [
    ["Typography", "#2f6b3a"],
    ["Interiors", "#c2456b"],
    ["Motion", "#bfe3d0"],
    ["Posters", "#d8d8d6"],
    ["Swiss", "#1fb04a"],
    ...(kind === "long" ? [["Spring identity: references", "#c2456b"]] : []),
    ...(hostile ? [[HOSTILE_COLLECTION, "#c2456b"]] : []),
  ] as const) {
    made[name] = (await client.call("collections.create", { name, color })).collection.id;
  }
  const into = [
    ...(kind === "bare" ? [] : ["Posters", "Swiss"]),
    ...(kind === "long" ? ["Typography", "Spring identity: references"] : []),
    ...(hostile ? [HOSTILE_COLLECTION] : []),
  ].map((n) => made[n]);
  for (const c of into) if (c) await client.call("collections.addItems", { id: c, itemIds: [id] });
  return id;
}

function InspectorStory(setup: Setup): ReactElement {
  const [{ client, library, agent }] = useState(() => {
    const library = new MockLibrary({
      items: 0,
      seed: 3,
      analysis: setup.pending ? "manual" : "auto",
      // The story's agent writes only where it adds a tag or a description.
      agentAccess: setup.agentTag !== undefined || setup.described !== undefined,
    });
    // The story's picture gets board 3's palette (or the one it asks for) once it has been read,
    // and the text the story gives (round 12, board 2).
    const fields = library.analysis.fields.bind(library.analysis);
    library.analysis.fields = (row) => {
      const f = fields(row);
      if (f.analysis !== "done") return f;
      const length =
        setup.text && hooks.textIds.includes(row.id) ? Array.from(setup.text.text).length : 0;
      const withText = length > 0 ? { ...f, imageTextLength: length } : f;
      if (row.id !== window.__inspectorMock?.id) return withText;
      const palette = setup.palette ?? BOARD;
      return {
        ...withText,
        palette: palette.map((color, i) => ({ color, share: SHARES[i] ?? 1 })),
      };
    };
    const answer = library.analysis.answer.bind(library.analysis);
    library.analysis.answer = (id) => {
      const a = answer(id);
      if (a === "pending" || !setup.text || !hooks.textIds.includes(id)) return a;
      return {
        id,
        text: setup.text.text,
        truncated: false,
        languages: setup.text.languages ?? ["en"],
      };
    };
    const real = createCoreClient(inProcessTransport(library.connect()));
    const hooks = {
      library,
      other: real,
      id: null as ItemID | null,
      textIds: [] as ItemID[],
      refuse: null as string | null,
      hold: null as string | null,
      held: [] as (() => void)[],
      release() {
        hooks.hold = null;
        for (const go of hooks.held.splice(0)) go();
      },
      calls: [] as string[],
    };
    window.__inspectorMock = hooks;
    const client: CoreClient = {
      call: ((command: string, ...args: unknown[]) => {
        hooks.calls.push(command);
        if (hooks.refuse === command) return Promise.reject(new Error("The library is busy"));
        const go = () =>
          (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
        if (hooks.hold === command)
          return new Promise<unknown>((done, fail) =>
            hooks.held.push(() => void go().then(done, fail)),
          );
        return go();
      }) as CoreClient["call"],
      subscribe: (h) => real.subscribe(h),
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    };
    const agent = storyAgent(library);
    return { library, client: leavable(client), agent };
  });
  const [host] = useState(() => {
    const h = storyHost(plainHost, setup.host, setup.seen ? { "notes.imageTextSeen": "true" } : {});
    if (window.__inspectorMock && h.preferences) window.__inspectorMock.preferences = h.preferences;
    return h;
  });
  const [ready, setReady] = useState(false);
  const [driving, setDriving] = useState(true);
  // Test hook: mounts the app again on the same host and library, as after a restart.
  const [mount, setMount] = useState(0);
  useEffect(() => {
    window.__remountShell = () => setMount((n) => n + 1);
    return () => {
      window.__remountShell = undefined;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    void seed(client, setup.item, setup).then(async (id) => {
      const row = library.tables.item.get(id);
      if (row) Object.assign(row, FILE[setup.item]);
      if (window.__inspectorMock) window.__inspectorMock.id = id;
      if (setup.agentTag) await agent.call("tags.add", { name: setup.agentTag, itemIds: [id] });
      if (setup.described) {
        const { words, own } = setup.described;
        await agent.call("descriptions.write", { descriptions: [{ id, words }] });
        if (own) await client.call("descriptions.write", { descriptions: [{ id, words: own }] });
        // Long ago, whenever the story is opened: a day near today would be told as how long it is.
        for (const [, row] of library.tables.item_description)
          row.updatedAt = Date.parse("2025-11-13T17:00:00Z");
      }
      setReady(true);
    });
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the library is ready.
  useEffect(() => {
    if (ready)
      void drive(setup)
        .then(frame)
        .then(frame)
        .then(() => setDriving(false));
  }, [ready]);
  if (!ready) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App key={mount} client={client} host={host} initial={{ view: "all" }} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Inspector",
  component: InspectorStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof InspectorStory>;
type Story = StoryObj<typeof InspectorStory>;

/** An image: its title, source, chips, note, what can be added, its colors and its facts. */
export const Image: Story = { args: { item: "image", show: "inspector", palette: BOARD } };
const MAKER = "Lena Orsund";
/** Who made it, between the title and where it is from. */
export const Maker: Story = {
  args: { item: "image", show: "inspector", palette: BOARD, maker: MAKER },
};
/** Several names, longer than the label is wide. */
export const MakerLong: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    maker:
      "Lena Orsund, Tomás Beltrán-Achterberg, Studio Quarterdeck and the students of the Hafenschule für Gestaltung",
  },
};
/** The name is being corrected, where it stands. */
export const MakerEdited: Story = {
  args: { item: "image", show: "maker", palette: BOARD, maker: MAKER },
};
/** Nobody was named, and a name is being written. */
export const MakerAdded: Story = { args: { item: "image", show: "maker", palette: BOARD } };
/** A save with nothing filed yet: no chips and no note, only the offers of them. */
export const NothingFiled: Story = { args: { item: "bare", show: "inspector", palette: BOARD } };
const DESCRIBED =
  "A printed poster for a summer festival at a harbor: large cream letters on blue, above an orange quarter circle and two pale round shapes. Bold, sunny and a little old-fashioned.";
/** What an agent said the picture shows, over the text read in it. */
export const Described: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    described: { words: DESCRIBED },
    text: { text: TEXT_THREE },
    seen: true,
  },
};
/** The person's own words over the agent's. */
export const DescribedByYou: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    described: { words: DESCRIBED, own: "The poster from the harbor, with the orange sun" },
  },
};
/** A palette of six colors, the most a palette holds. */
export const PaletteSix: Story = { args: { item: "image", show: "inspector", palette: SIX } };
/** A palette of one color (a plain white picture). */
export const PaletteOne: Story = {
  args: { item: "image", show: "inspector", palette: [0xffffff] },
};
/** A picture not read yet: a blank strip holds its colors' place. */
export const PalettePending: Story = { args: { item: "image", show: "inspector", pending: true } };
/** A color's menu: Copy, then "Show Items of This Color" (round 14). */
export const PaletteMenu: Story = {
  args: { item: "image", show: "swatchMenu", palette: BOARD },
};
/** A color focused by keyboard: its value under the strip. */
export const PaletteFocused: Story = {
  args: { item: "image", show: "swatch", palette: BOARD },
};
/** A link with no picture: its address is on the stage, the page it was found on in the label. */
export const Link: Story = { args: { item: "link", show: "inspector" } };
/** In the Mac app: "Show in Finder" under the file name (round 10). */
export const ShowInFinder: Story = { args: { item: "image", show: "inspector", host: true } };
/** A video: the facts give its length. */
export const Video: Story = { args: { item: "video", show: "inspector" } };
/** The tag field open, its list matching what was typed. */
export const TagField: Story = { args: { item: "image", show: "tags" } };
/** The collections list open, the item's collections ticked. */
export const CollectionsList: Story = { args: { item: "image", show: "collections" } };
/** A note being written: the field grows with its text. */
export const NoteWriting: Story = { args: { item: "image", show: "note" } };
/** Long values, folded: 60 tags, a 20,000-character note, a 255-character file name. */
export const LongValues: Story = { args: { item: "long", show: "inspector" } };
/** No source link: no line for one. */
export const NoSourceLink: Story = { args: { item: "plain", show: "inspector" } };
/** For the interaction tests: a save with nothing filed yet. */
export const EditBare: Story = {
  args: { item: "bare", show: "inspector", palette: BOARD },
  tags: ["no-snap"],
};
/** For the interaction tests: an image, nothing opened. */
export const Edit: Story = {
  args: { item: "image", show: "inspector", palette: BOARD },
  tags: ["no-snap"],
};
/** Text in Picture (round 12, board 2): three lines, shown whole. */
export const TextThreeLines: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    text: { text: TEXT_THREE },
    seen: true,
  },
};
/** Twelve lines: stopped after five, with "Show All · n words". */
export const TextTwelveLines: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    text: { text: TEXT_TWELVE },
    seen: true,
  },
};
/** Twelve lines, all shown, with "Show Less". */
export const TextTwelveLinesOpen: Story = {
  args: {
    item: "image",
    show: "textOpen",
    palette: BOARD,
    text: { text: TEXT_TWELVE },
    seen: true,
  },
};
/** Read in two languages: "Read as Japanese and English" (board 2, w5). */
export const TextTwoLanguages: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    title: "Night market flyer",
    text: { text: NIGHT_MARKET, languages: ["ja", "en"] },
    seen: true,
  },
};
/** A picture with text, still being read: no Text in Picture until the text comes (fault 7). */
export const TextReading: Story = {
  args: { item: "image", show: "inspector", pending: true, text: { text: TEXT_THREE } },
};
/** The line said once over the first text shown, with its × (board 2, w8). */
export const TextOnce: Story = {
  args: { item: "image", show: "inspector", palette: BOARD, text: { text: TEXT_SEVEN } },
};
/** A tag an agent added carries the agents' icon, beside the person's own (board 2, w3). */
export const AgentTag: Story = {
  args: { item: "image", show: "inspector", palette: BOARD, agentTag: "summer" },
};
/** For the interaction tests: seven lines of text, the line said once, a second picture. */
export const EditText: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    text: { text: TEXT_SEVEN },
    second: true,
  },
  tags: ["no-snap"],
};
/** For the interaction tests: one long line of text that wraps past five lines. */
export const EditTextWrapped: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    text: { text: `${SEVEN[3]} `.repeat(8).trim() },
    seen: true,
  },
  tags: ["no-snap"],
};
/** For the interaction tests: text from outside at its worst, and language tags to match. */
export const EditTextHostile: Story = {
  args: {
    item: "image",
    show: "inspector",
    palette: BOARD,
    text: {
      text: HOSTILE_TEXT,
      languages: ["und", "x-private", "e", "abcdefghijklmnopqrstuvwxyzabcdefghi", "ar", "he", "en"],
    },
    seen: true,
  },
  tags: ["no-snap"],
};
/** For the interaction tests: a picture whose text arrives when the test says. */
export const EditTextPending: Story = {
  args: { item: "image", show: "inspector", pending: true, text: { text: TEXT_THREE } },
  tags: ["no-snap"],
};
/** For the interaction tests: an image whose palette arrives when the test says. */
export const EditPending: Story = {
  args: { item: "image", show: "inspector", pending: true },
  tags: ["no-snap"],
};
/** For the interaction tests: as EditPending, with a second picture, so Similar has a row. */
export const EditPendingSimilar: Story = {
  args: { item: "image", show: "inspector", pending: true, second: true },
  tags: ["no-snap"],
};

/** Hostile text in every field of a link (tests only, no picture). */
export const Hostile: Story = { args: { item: "hostile", show: "inspector" }, tags: ["no-snap"] };

/** Hostile text in every field of a file whose source is not an address (tests only). */
export const HostileFile: Story = {
  args: { item: "hostileFile", show: "inspector" },
  tags: ["no-snap"],
};
