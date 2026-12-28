// Runs of screenshots in the Inbox, on the mock core: each lies as one stack among the other items,
// opens in the page, and can be taken apart. The screens are drawn in code (screens.ts).
import type { ItemID } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyPreferences } from "./fakeHost.ts";
import { groundOf, screen } from "./screens.ts";
import { storyAgent } from "./storyAgent.ts";

declare global {
  interface Window {
    /** Test hooks: the library, another client (an agent) on it, and the commands that were sent. */
    __runsMock?: {
      library: MockLibrary;
      agent: CoreClient;
      calls: string[];
      ids(app: string): ItemID[];
    };
  }
}

/** Screenshots of one app, one every 20 s, or a picture by itself. */
interface Shots {
  /** Empty where nobody knows what they show. */
  app: string;
  count: number;
  /** Their sizes, over and over. */
  shapes?: [number, number][];
  /** One of these has lost its file. */
  gone?: number;
  /** They are pictures of a page, not screenshots. */
  pictures?: boolean;
  /** The first shows this step of the app; default the first. */
  from?: number;
}

interface Setup {
  /** Newest first. */
  inbox: Shots[];
  /** Goes into the stack that lies there, the first of them at 0. */
  open?: number;
  /** Selects it. */
  select?: number;
  view?: "inbox" | "all";
  /** Goes through the Inbox, and presses these keys there. */
  sort?: string[];
}

const WINDOW: [number, number] = [1440, 940];
const PHONE: [number, number] = [1170, 2532];
const PART: [number, number] = [880, 420];
const COLLECTIONS = ["First runs", "Empty pages", "Forms", "Type", "Posters", "Maps"];
const NEWEST = Date.UTC(2026, 11, 22, 14, 7, 12);
const two = (n: number) => String(n).padStart(2, "0");

/** As macOS names it, by the clock on the wall here. */
function fileNameAt(at: number): string {
  const d = new Date(at);
  const hour = d.getHours();
  return `Screenshot ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} at ${hour % 12 || 12}.${two(d.getMinutes())}.${two(d.getSeconds())}\u202f${hour < 12 ? "AM" : "PM"}.png`;
}

function libraryOf(inbox: Shots[]): { library: MockLibrary; gone: ItemID[] } {
  let at = 0;
  const items = inbox.flatMap(({ app, count, shapes = [WINDOW] }, run) => {
    at += 20 * 60_000;
    return Array.from({ length: count }, (_, i) => {
      const [width, height] = shapes[(count - 1 - i) % shapes.length] as [number, number];
      at += 20_000;
      const title = `${run}/${count - 1 - i}`;
      return { title, age: at, width, height, color: groundOf(app) };
    });
  });
  const library = new MockLibrary({
    library: { collections: COLLECTIONS.map((name) => ({ name })), items },
    agentAccess: true,
  });
  const rows = [...library.tables.item.values()];
  const gone: ItemID[] = [];
  const newest = Math.max(...rows.map((r) => r.addedAt));
  for (const row of rows) {
    const [run = 0, n = 0] = (row.title ?? "").split("/").map(Number);
    const shots = inbox[run] as Shots;
    shown.set(row.id, { app: shots.app, n: n + (shots.from ?? 0) });
    const taken = NEWEST - (newest - row.addedAt);
    row.capturedAt = taken;
    if (!shots.pictures) row.fileName = fileNameAt(taken);
    delete row.title;
    if (shots.app && !shots.pictures) row.sourceTitle = shots.app;
    if (shots.gone === n) gone.push(row.id);
  }
  return { library, gone };
}

/** What each item is a picture of, for the drawing. */
const shown = new Map<ItemID, { app: string; n: number }>();

const frame = () => new Promise<void>((go) => requestAnimationFrame(() => go()));
async function until<T>(ready: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const it = ready();
    if (it) return it;
    await frame();
  }
}

function RunsStory(setup: Setup): ReactElement | null {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices } | null>(null);
  const [driving, setDriving] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a story is set up once.
  useEffect(() => {
    const { library, gone: lost } = libraryOf(setup.inbox);
    const real = createCoreClient(inProcessTransport(library.connect()));
    const calls: string[] = [];
    const agent = storyAgent(library);
    window.__runsMock = {
      library,
      agent,
      calls,
      ids: (app) =>
        [...library.tables.item.values()].filter((r) => r.sourceTitle === app).map((r) => r.id),
    };
    const client: CoreClient = {
      ...real,
      call: ((command: string, ...args: unknown[]) => {
        calls.push(command);
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
    };
    const host: HostServices = {
      preferences: storyPreferences(),
      // A host that reaches the files, as the Mac app does: a missing one shows on its card.
      reveal: async () => {},
      mediaUrl: (item, use) => {
        const of = shown.get(item.id) ?? { app: item.sourceTitle ?? "", n: 0 };
        return item.kind !== "image" || use === "play"
          ? undefined
          : screen(of.app, of.n, item.width, item.height);
      },
    };
    let gone = false;
    void (async () => {
      setEnv({ client, host });
      const shell = () =>
        document.querySelector(".sq-shell:not([data-settling]) .sq-grid-card > img[data-loaded]");
      await until(shell);
      library.removeOriginals(lost);
      const card = (n: number) =>
        document.querySelectorAll<HTMLElement>(".sq-grid-card:has(> .sq-grid-pages)")[n];
      if (setup.open !== undefined) {
        const stack = await until(() => card(setup.open as number));
        stack.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        await until(() => document.querySelector(".sq-shell-head"));
      }
      if (setup.select !== undefined) (await until(() => card(setup.select as number))).click();
      if (setup.open === 0 && setup.inbox[0]?.gone !== undefined)
        await until(() => document.querySelector(".sq-grid-card[data-missing]"));
      if (setup.sort) {
        const press = (init: KeyboardEventInit) =>
          (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
          );
        press({ key: "i", metaKey: true, shiftKey: true });
        await until(() => document.querySelector(".sq-sort-run img, .sq-sort-run [data-plain]"));
        for (const key of setup.sort) {
          press({ key });
          await frame();
        }
      }
      await frame();
      await Promise.allSettled(document.getAnimations().map((a) => a.finished));
      if (!gone) setDriving(false);
    })();
    return () => {
      gone = true;
      delete window.__runsMock;
    };
  }, []);
  return (
    // The helper waits while this is here: the story has not come to what it shows.
    <div data-settling={driving ? "" : undefined} style={{ display: "contents" }}>
      {env ? (
        <App
          client={env.client}
          host={env.host}
          initial={{ view: setup.view ?? "inbox" }}
          library={{ countInbox: true }}
        />
      ) : null}
    </div>
  );
}

export default {
  title: "App/Runs",
  component: RunsStory,
  parameters: { layout: "fullscreen" },
  // The head of an opened run says the day by its name while that is within the week.
  tags: ["snap-wide", "snap-day-2026-12-25"],
} satisfies Meta<typeof RunsStory>;
type Story = StoryObj<typeof RunsStory>;

/** A week's Inbox: an app's first run, two that were compared, one long one, and others by themselves. */
const WEEK: Shots[] = [
  { app: "Harbor", count: 9 },
  { app: "Orchard", count: 1, from: 4, pictures: true, shapes: [[1200, 1500]] },
  { app: "Tideline", count: 2, from: 6 },
  { app: "Ledger", count: 60, shapes: [WINDOW, PART] },
  { app: "Orchard", count: 6, shapes: [PHONE] },
  { app: "", count: 4, from: 2, shapes: [PART, WINDOW, PHONE] },
  { app: "Tideline", count: 1, from: 3 },
  { app: "", count: 1, from: 7, pictures: true, shapes: [[1500, 1000]] },
  { app: "Harbor", count: 1, from: 5, shapes: [PART] },
  { app: "Ledger", count: 3, shapes: [PART, WINDOW], gone: 0 },
];

/** Every run is one stack among the items that are by themselves. */
export const Stacks: Story = { args: { inbox: WEEK } };
/** A press selects all of a run. */
export const Selected: Story = { args: { inbox: WEEK, select: 0 } };
/** Inside one: its pictures in the order they were taken. */
export const Opened: Story = { args: { inbox: WEEK, open: 0 } };
/** Of many shapes, one without its file, and nobody knows what they show. */
export const OpenedMixed: Story = {
  args: {
    inbox: [{ app: "", count: 7, shapes: [WINDOW, PART, PHONE, PART], gone: 3 }, ...WEEK],
    open: 0,
  },
};
/** The longest name an app may have, in the narrowest window. */
export const OpenedNarrow: Story = {
  args: {
    inbox: [
      {
        app: "Harbor for Teams and Everyone Who Works With Them (Beta)",
        count: 60,
        shapes: [WINDOW, PART],
      },
    ],
    open: 0,
  },
  tags: ["snap-width-720", "snap-height-820"],
};
export const Narrow: Story = {
  args: { inbox: WEEK },
  tags: ["snap-width-720", "snap-height-820"],
};

/** Sort has a whole run on the stage: its first picture, all of them in small, and one key. */
export const Sorted: Story = { args: { inbox: WEEK, sort: [] } };
/** More than the row holds, and the longest name an app may have. */
export const SortedNarrow: Story = {
  args: {
    inbox: [
      {
        app: "Harbor for Teams and Everyone Who Works With Them (Beta)",
        count: 60,
        shapes: [WINDOW, PART, PHONE],
        gone: 1,
      },
      { app: "Tideline", count: 2 },
    ],
    sort: [],
  },
  tags: ["snap-width-720", "snap-height-820"],
};
/** Taken apart: the second of nine, by itself. */
export const OneByOne: Story = { args: { inbox: WEEK, sort: ["o", "1"] } };

/** For the interaction tests. */
export const Playground: Story = { args: { inbox: WEEK }, tags: ["no-snap"] };
