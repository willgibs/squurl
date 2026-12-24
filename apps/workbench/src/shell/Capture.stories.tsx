// Saves that come in by hand, and arrivals (round 17, R17-2). Each story holds its moment: files
// over the grid with the rail lit (a1), over a collection's row (a2) and over a collection's card
// on the Collections screen (a3) with the words by the pointer; a pasted address with its card
// and toast (b); a run of arrivals from the iPhone (c, A) and what arrived while Squurl was closed
// (d, A). The drags are the page's own drag events with a built DataTransfer, so everything on
// screen is the real shell's; nothing reaches the system's drag or pasteboard.
import type { ItemID, WatchedFolderID } from "@squurl/api/types";
import {
  App,
  type HostFiles,
  type HostServices,
  type InitialState,
  type UpdateState,
} from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MOCK_PHONE_FOLDER, MOCK_WATCHED_FOLDERS, MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences, withFakeHost } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hooks: the story's core and the agent that stands for another client. */
    __captureMock?: { library: MockLibrary; client: CoreClient };
  }
}

interface Setup {
  initial?: InitialState;
  /** Watched folders as the core lists them, and the counts kept at the last look. */
  folders?: boolean;
  seen?: Record<string, number>;
  /** Steps on the page once it has settled; the screenshot waits for them. */
  drive?: () => Promise<void>;
  /** The Mac app's way in and its updates: what was opened with the app before the window came. */
  opened?: HostFiles;
  /** The same way in: what each drop, paste and choice carries, by path. */
  given?: HostFiles;
}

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

/** `n` small PNG files, as Finder's drag carries them. */
function files(n: number): DataTransfer {
  const dt = new DataTransfer();
  for (let i = 0; i < n; i++) {
    dt.items.add(
      new File([new Uint8Array([137, 80, 78, 71, i])], `shot-${i}.png`, { type: "image/png" }),
    );
  }
  return dt;
}

/** A drag from outside entering the window and resting over `el` at its middle (or `at`). */
function dragOver(el: Element, dt: DataTransfer, fx = 0.5, fy = 0.5): void {
  const r = el.getBoundingClientRect();
  const at = { clientX: r.left + r.width * fx, clientY: r.top + r.height * fy };
  for (const type of ["dragenter", "dragover"]) {
    el.dispatchEvent(
      new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, ...at }),
    );
  }
}

const row = (name: string) =>
  until(() =>
    [...document.querySelectorAll<HTMLElement>(".sq-shell-rail .sq-rail-row")].find(
      (a) => a.textContent === name,
    ),
  );

const card = (name: string) =>
  until(() =>
    [...document.querySelectorAll<HTMLElement>(".sq-collection[data-drop]")].find(
      (c) => c.querySelector(".sq-collection-title")?.textContent === name,
    ),
  );

function CaptureStory({ initial, folders, seen, drive, opened, given }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    if (folders) library.service.folders.set([...MOCK_WATCHED_FOLDERS, MOCK_PHONE_FOLDER]);
    const client = createCoreClient(inProcessTransport(library.connect()));
    window.__captureMock = { library, client };
    const host: HostServices = {
      mediaUrl: storyMediaUrl,
      preferences: storyPreferences(
        seen ? { [`inbox.arrivalsSeen:${library.id}`]: JSON.stringify(seen) } : {},
      ),
    };
    if (!opened && !given) return { client, host };
    // The Mac app's: files by path, those opened with it, and updates of its own.
    const files = async () => given ?? { paths: [] };
    const early = async () => opened ?? { paths: [] };
    const intake = { drop: files, paste: files, choose: files, opened: early };
    return { client, host: { ...withFakeHost(host, UP_TO_DATE), intake } };
  });
  const [driving, setDriving] = useState(!!drive);
  useEffect(() => {
    if (!drive) return;
    void (async () => {
      await until(settled);
      await drive();
      await frame();
      setDriving(false);
    })();
  }, [drive]);
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={{ view: "all", ...initial }} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

const UP_TO_DATE: UpdateState = {
  phase: "idle",
  reason: null,
  automatic: true,
  current: "1.0",
  available: null,
  lastChecked: "2026-11-13T09:12:00.000Z",
  error: null,
  noteDismissed: false,
  updatedFrom: null,
};

export default {
  title: "App/Capture",
  component: CaptureStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof CaptureStory>;
type Story = StoryObj<typeof CaptureStory>;

/** a1: files over the grid: the scrim covers the grid only, the rail stays lit, the capsule. */
export const OverGrid: Story = {
  args: {
    drive: async () => {
      const grid = await until(() => document.querySelector(".sq-shell-grid"));
      dragOver(grid, files(3), 0.55, 0.45);
      await until(() => document.querySelector(".sq-shell-drop"));
    },
  },
};

/** a2: three files over a collection's row: DR1's ink edge and its words by the pointer. */
export const OverRow: Story = {
  args: {
    drive: async () => {
      dragOver(await row("Interiors"), files(3), 0.6);
      await until(() => document.querySelector(".sq-shell-drop-pointer"));
    },
  },
};

/** Files over an empty collection: every empty one opens to a shelf's height to aim at. */
export const OverEmptyCard: Story = {
  args: {
    initial: { mode: "collections" },
    drive: async () => {
      const bounds = (await card("Posters")).getBoundingClientRect();
      dragOver(await card("Posters"), files(3), 120 / bounds.width, 0.6);
      // The place opens, and the shelves below have made room.
      await until(() => (document.querySelector(".sq-shelf-empty")?.clientHeight ?? 0) > 100);
      await until(() => !document.getAnimations().some((a) => a.playState === "running"));
    },
  },
};

/** a3: three files over a collection's card on the Collections screen: it rises above the scrim. */
export const OverCard: Story = {
  args: {
    initial: { mode: "collections" },
    drive: async () => {
      dragOver(await card("Interiors"), files(3), 0.6, 0.4);
      await until(() => document.querySelector(".sq-shell-drop-pointer"));
    },
  },
};

/** b: a pasted address: the link's card first in the grid and the toast "Added a link". */
export const LinkPasted: Story = {
  args: {
    drive: async () => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "https://journal.example.org/notes/grids");
      document.body.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
      await until(() => document.querySelector(".sq-toast"));
    },
  },
};

/** c, A: three pictures from the iPhone, said by one quiet toast with Show. */
export const Arrived: Story = {
  args: {
    folders: true,
    drive: async () => {
      const mock = await until(() => window.__captureMock);
      const page = await mock.client.call("items.query", { limit: 3 });
      mock.library.emit({
        event: "inbox.arrived",
        at: new Date().toISOString(),
        folderId: MOCK_PHONE_FOLDER.id as WatchedFolderID,
        name: MOCK_PHONE_FOLDER.name,
        kind: "phone",
        count: 3,
        itemIds: page.rows.map((r) => r[0] as ItemID),
      });
      await until(() => document.querySelector(".sq-toast"));
    },
  },
};

/** d, A: forty pictures arrived while Squurl was closed: the same toast, once, with the total. */
export const ArrivedWhileClosed: Story = {
  args: {
    folders: true,
    seen: {
      [MOCK_WATCHED_FOLDERS[0]?.id ?? ""]: 177,
      [MOCK_WATCHED_FOLDERS[1]?.id ?? ""]: 37,
      [MOCK_WATCHED_FOLDERS[2]?.id ?? ""]: 0,
      [MOCK_PHONE_FOLDER.id]: 0,
    },
    drive: async () => {
      await until(() => document.querySelector(".sq-toast"));
    },
  },
};

/** For the interaction tests: the library at rest, with its watched folders. */
export const Playground: Story = { args: { folders: true }, tags: ["no-snap"] };

/** A collection saved as a file, opened with the app; its ending was lost, and the host tells it. */
export const OpenedCollection: Story = {
  args: {
    opened: { paths: ["/tmp/scratch/Smart ring"], collections: ["/tmp/scratch/Smart ring"] },
  },
  tags: ["no-snap"],
};

/**
 * The Mac app's way in, for whatever is dropped: a picture, a PDF, a TIFF and a ZIP, which
 * the app, having looked at the bytes, says it does not take.
 */
export const GivenByPath: Story = {
  args: {
    given: {
      paths: ["Harbor.png", "Catalog.pdf", "Scan 004.tiff", "Fonts.zip"].map((n) => `/tmp/${n}`),
      unsupported: ["/tmp/Fonts.zip"],
    },
  },
  tags: ["no-snap"],
};

/** A 2 x 2 PNG per name, each `seed` changing one pixel so every file is its own content. */
function pngs(list: [name: string, seed: number][]): DataTransfer {
  const b64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
  const dt = new DataTransfer();
  for (const [name, seed] of list) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    bytes[bytes.length - 20] = seed;
    dt.items.add(new File([bytes], name, { type: "image/png" }));
  }
  return dt;
}

/** Drops files on the grid (the page's own drag events) and waits for the library to hold them. */
async function dropAndWait(list: [string, number][], grows: number): Promise<ItemID[]> {
  const mock = await until(() => window.__captureMock);
  const total = async () => (await mock.client.call("items.query", { limit: 1 })).total;
  const before = await total();
  const grid = await until(() => document.querySelector(".sq-grid"));
  const dt = pngs(list);
  for (const type of ["dragenter", "dragover", "drop"]) {
    grid.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }
  for (;;) {
    if ((await total()) >= before + grows) break;
    await frame();
  }
  const page = await mock.client.call("items.query", { limit: Math.max(grows, 1) });
  return page.rows.map((r) => r[0] as ItemID);
}

/** One save in the library and one in the Trash, both dropped again: "Already in Squurl: …". */
export const MixedDuplicates: Story = {
  args: {
    drive: async () => {
      const mock = await until(() => window.__captureMock);
      const binned = await dropAndWait([["Studio wall.png", 21]], 1);
      await mock.client.call("items.trash", { ids: binned });
      await dropAndWait([["Harbor poster.png", 22]], 1);
      await dropAndWait(
        [
          ["Harbor poster.png", 22],
          ["Studio wall.png", 21],
        ],
        0,
      );
      await until(() =>
        document.querySelector(".sq-toast")?.textContent?.includes("Already in Squurl"),
      );
    },
  },
};

/** One new file and one already saved, in one drop: "Added 1 item" with Undo, the other under it. */
export const AddedWithDuplicate: Story = {
  args: {
    drive: async () => {
      await dropAndWait([["Harbor poster.png", 22]], 1);
      await dropAndWait(
        [
          ["Kerning study.png", 23],
          ["Harbor poster.png", 22],
        ],
        1,
      );
      await until(() => document.querySelector(".sq-toast .sq-toast-description"));
    },
  },
};
