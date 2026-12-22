// Sorting the Inbox, one save at a time, on the mock core. Every picture is drawn here in code: a
// collection's pictures share its colors, which is what the mock compares looks by, so the saves
// that wait in the Inbox are offered the collection they look like.
import type { ItemID } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyPreferences } from "./fakeHost.ts";
import clipUrl from "./media/dusk.mp4?url";
import { storyAgent } from "./storyAgent.ts";

declare global {
  interface Window {
    /** Test hooks: the library, another client (an agent) on it, and a core that can refuse or wait. */
    __sortMock?: {
      library: MockLibrary;
      agent: CoreClient;
      calls: string[];
      /** A command whose calls are refused. */
      refuse: string | null;
      /** While true every call waits for `release()`. */
      hold: boolean;
      release(): void;
      id(title: string): ItemID;
      collectionsOf(title: string): string[];
      kept(): string | undefined;
    };
  }
}

/** Each collection and its two colors; Tilework is inside Pattern. */
const COLLECTIONS: [name: string, ground: number, ink: number, parent?: string][] = [
  ["Posters", 0xe8dcc4, 0xc8442a],
  ["Vessels", 0x2f4a46, 0xb9d3c6],
  ["Pattern", 0x7a4b2c, 0xe3b779],
  ["Tilework", 0xdfe8ee, 0x2b5fa8, "Pattern"],
  ["Woodblocks", 0x33566e, 0xe0cfa3],
  ["Books", 0x6e1f24, 0xd9c08c],
  ["Dress", 0xd7a6a0, 0x40252b],
  ["Botanical", 0xeef0dc, 0x4f7a3f],
  ["Buildings", 0xc9b9a0, 0x51483d],
  ["Maps and Diagrams", 0xb7ab8a, 0x3f4a35],
  ["Signage", 0x1d1d20, 0xf2c230],
];
const MORE =
  "Icons Interiors Furniture Photography Landscapes Birds Jewelry Clocks Film Titles".split(" ");
const SHAPES: [number, number][] = [
  [1200, 1600],
  [1600, 1200],
  [1400, 1400],
  [1600, 1000],
];
const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

function art(title: string, w: number, h: number): string {
  const [name = "", n = "0"] = title.split(" no. ");
  const [, ground, ink] = COLLECTIONS.find(([c]) => c === name) ?? ["", 0xdddddd, 0x555555];
  const i = Number(n);
  const r = Math.min(w, h) * (0.24 + (i % 3) * 0.05);
  const bars = Array.from({ length: 3 + (i % 3) }, (_, k) => {
    const y = h * 0.68 + k * h * 0.055;
    return `<rect x="${w * 0.12}" y="${y}" width="${w * (0.76 - ((k + i) % 3) * 0.17)}" height="${h * 0.02}"/>`;
  });
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${hex(ground)}"/><g fill="${hex(ink)}"><circle cx="${w * (0.36 + (i % 4) * 0.09)}" cy="${h * 0.37}" r="${r}"/>${bars.join("")}</g></svg>`,
  )}`;
}

interface Setup {
  /** The saves in the Inbox, newest first: a collection's name for a picture that looks like it. */
  inbox?: string[];
  /** How many collections there are: 11 are drawn, more are empty ones. */
  collections?: number;
  /** Kinds without a picture, after the pictures. */
  words?: ("link" | "note" | "long" | "file" | "video")[];
  /** Keys pressed once Sort is open, one after another. */
  keys?: string[];
  /** Typed into the field that a key opened. */
  type?: string;
  /** Left closed: the Inbox with its button. */
  closed?: boolean;
  preferences?: Record<string, string>;
}

const MINUTE = 60_000;
const DAY = 86_400_000;

function libraryOf({ inbox = [], collections = 11 }: Setup): MockLibrary {
  const shown = COLLECTIONS.slice(0, collections);
  const names = [
    ...shown.map(([name, , , parent]) => ({ name, ...(parent ? { parent } : {}) })),
    ...Array.from({ length: Math.max(0, collections - 11) }, (_, i) => ({
      name: `${MORE[i % MORE.length]}${i >= MORE.length ? ` ${Math.floor(i / MORE.length) + 1}` : ""}`,
    })),
  ];
  const picture = (of: string, n: number, age: number, at: string[]) => {
    const [, ground = 0, ink = 0] = COLLECTIONS.find(([c]) => c === of) ?? [];
    const [width, height] = SHAPES[n % SHAPES.length] as [number, number];
    const palette = [
      { color: ground, share: 700 },
      { color: ink, share: 300 },
    ];
    return { title: `${of} no. ${n}`, age, width, height, collections: at, palette };
  };
  const filed = shown.flatMap(([name], c) =>
    Array.from({ length: 6 }, (_, i) => picture(name, i, (30 + c + i) * DAY, [name])),
  );
  const seen = new Map<string, number>();
  const waiting = inbox.map((of, i) => {
    const n = (seen.get(of) ?? 9) + 1;
    seen.set(of, n);
    return picture(of, n, (i + 1) * MINUTE, []);
  });
  return new MockLibrary({
    library: { collections: names, items: [...filed, ...waiting] },
    agentAccess: true,
  });
}

const LONG = Array.from(
  { length: 12 },
  (_, i) =>
    `Sheet ${i + 1}. The early sheets lean towards brick and the later ones towards vermilion; the difference is mostly the paper showing through, so proof two side by side before deciding.`,
).join("\n\n");

async function addWords(client: CoreClient, words: NonNullable<Setup["words"]>): Promise<void> {
  const input = {
    link: {
      kind: "url",
      url: "https://example.com/type-specimens",
      title: "Type specimens to revisit",
    },
    note: {
      kind: "note",
      text: "Looking for a warmer red for the spring poster: somewhere between brick and vermilion.",
    },
    long: { kind: "note", text: LONG },
    file: {
      kind: "data",
      mime: "application/x-palette",
      fileName: "Palette export.sqx",
      base64: "AAEC",
    },
    video: {
      kind: "data",
      mime: "video/mp4",
      fileName: "Dusk over the bay.mp4",
      base64: "AAECAw==",
    },
  } as const;
  for (const w of words) await client.call("items.add", { inputs: [input[w]] });
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
async function until(done: () => unknown): Promise<void> {
  while (!done()) await frame();
}
const press = (key: string) => {
  const [name = "", shift] = key.split("+").reverse();
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", {
      key: name,
      code: /^\d$/.test(name) ? `Digit${name}` : name,
      shiftKey: shift === "Shift",
      bubbles: true,
      cancelable: true,
    }),
  );
};

function SortStory(setup: Setup): ReactElement | null {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices } | null>(null);
  const [driving, setDriving] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a story is set up once.
  useEffect(() => {
    const library = libraryOf(setup);
    const real = createCoreClient(inProcessTransport(library.connect()));
    const waiting: (() => void)[] = [];
    const kept = storyPreferences(setup.preferences);
    const titled = (title: string) => {
      const row = [...library.tables.item.values()].find((r) => r.title === title);
      if (!row) throw new Error(`no save ${title}`);
      return row.id;
    };
    const mock: NonNullable<Window["__sortMock"]> = {
      library,
      agent: storyAgent(library),
      calls: [],
      refuse: null,
      hold: false,
      release() {
        mock.hold = false;
        for (const go of waiting.splice(0)) go();
      },
      id: titled,
      collectionsOf(title) {
        const id = titled(title);
        return [...library.tables.collection_item.values()]
          .filter((r) => r.itemId === id)
          .map((r) => library.tables.collection.get(r.collectionId)?.name ?? "");
      },
      kept: () =>
        Object.entries(kept.initial).find(([key]) => key.startsWith("inbox.sortLater:"))?.[1],
    };
    window.__sortMock = mock;
    const client: CoreClient = {
      ...real,
      call: (async (command: string, ...args: unknown[]) => {
        mock.calls.push(command);
        if (mock.hold) await new Promise<void>((go) => waiting.push(go));
        if (mock.refuse === command) throw new Error("the disk is full");
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
    };
    const host: HostServices = {
      preferences: kept,
      mediaUrl: (item, use) => {
        if (item.kind === "video")
          return use === "play" ? clipUrl : art("Posters no. 1", 1600, 900);
        if (item.kind !== "image" || use === "play") return undefined;
        return art(item.title ?? "", item.width, item.height);
      },
    };
    let gone = false;
    void (async () => {
      await addWords(real, setup.words ?? []);
      if (gone) return;
      setEnv({ client, host });
      await until(
        () =>
          document.querySelector(".sq-shell") &&
          !document.querySelector(".sq-shell[data-settling]"),
      );
      if (!setup.closed) {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "I", metaKey: true, shiftKey: true, bubbles: true }),
        );
        const settled = () => document.querySelector(".sq-shell[data-sort]") && ready();
        await until(settled);
        for (const key of setup.keys ?? []) {
          press(key);
          await frame();
          await until(settled);
        }
        const field = document.activeElement;
        if (setup.type && field instanceof HTMLInputElement) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
            field,
            setup.type,
          );
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await frame();
        await Promise.allSettled(document.getAnimations().map((a) => a.finished));
      }
      if (!gone) setDriving(false);
    })();
    return () => {
      gone = true;
      delete window.__sortMock;
    };
  }, []);
  return (
    // The helper waits while this is here: the story has not come to what it shows.
    <div data-settling={driving ? "" : undefined} style={{ display: "contents" }}>
      {env ? (
        <App
          client={env.client}
          host={env.host}
          initial={{ view: "inbox" }}
          library={{ countInbox: true }}
        />
      ) : null}
    </div>
  );
}

/** Sort shows a save whose offer is known, or its end. */
const ready = () => {
  const at = document.querySelector<HTMLElement>(".sq-shell")?.dataset.sort;
  return at === "save" || !!document.querySelector(".sq-sort-end");
};

export default {
  title: "App/Sort",
  component: SortStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof SortStory>;
type Story = StoryObj<typeof SortStory>;

const TWELVE = [
  "Vessels",
  "Tilework",
  "Posters",
  "Vessels",
  "Books",
  "Botanical",
  "Posters",
  "Signage",
  "Woodblocks",
  "Tilework",
  "Dress",
  "Buildings",
];

/** The Inbox, with the button that sorts it. */
export const Inbox: Story = { args: { inbox: TWELVE, closed: true } };
/** A save that looks like what is in Vessels, after one was added: Return adds it there. */
export const Offer: Story = { args: { inbox: TWELVE, keys: ["1"] } };
/** The list: where similar items are, then the others. */
export const Choosing: Story = { args: { inbox: TWELVE, keys: ["c"] } };
/** Typed: what holds the words, and the way to make one. */
export const Finding: Story = { args: { inbox: TWELVE, keys: ["c"], type: "di" } };
/** In two collections: Shift and a number adds and stays, and Return goes on. */
export const InTwo: Story = { args: { inbox: TWELVE, keys: ["Shift+3", "Shift+4"] } };
/** No collection yet: the bar asks for the first one's name. */
export const FirstCollection: Story = {
  args: { inbox: ["Posters", "Vessels", "Books"], collections: 0 },
};
/** A link, which has no picture. */
export const Link: Story = { args: { words: ["link"] } };
/** What was passed over, shown together at the end. */
export const PassedOver: Story = {
  args: {
    inbox: TWELVE,
    words: ["link", "note"],
    keys: ["1", ...Array.from({ length: 13 }, () => "j")],
  },
};
/** Everything is in a collection. */
export const Emptied: Story = { args: { inbox: ["Posters", "Vessels"], keys: ["1", "2"] } };
/** The narrowest window. */
export const Narrow: Story = {
  args: { inbox: TWELVE, keys: ["2"] },
  tags: ["snap-width-720", "snap-height-820"],
};

/** For the interaction tests. */
export const Playground: Story = {
  args: { inbox: TWELVE, words: ["file", "note", "link", "video"] },
  tags: ["no-snap"],
};
export const ManyCollections: Story = {
  args: { inbox: TWELVE, collections: 71 },
  tags: ["no-snap"],
};
export const NoCollections: Story = {
  args: { inbox: ["Posters", "Vessels", "Books"], collections: 0 },
  tags: ["no-snap"],
};
export const Three: Story = {
  args: { inbox: ["Posters", "Vessels", "Books"], collections: 2 },
  tags: ["no-snap"],
};
export const LongNote: Story = { args: { words: ["long"] }, tags: ["no-snap"] };
export const Closed: Story = { args: { inbox: TWELVE, closed: true }, tags: ["no-snap"] };
