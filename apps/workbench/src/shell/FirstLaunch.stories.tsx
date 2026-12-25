// The first launch (round 14, R14-2, A, A and A): the empty library's start with its three ways
// in, the drop over it, and the sample library opened and left at run time. The host here stands
// in for the Mac app's: the person's library is one mock core and `sampleLibrary` makes a fresh
// second one each time, as the Mac app makes a fresh worker. Drags and pastes are the page's own
// events with a built DataTransfer; nothing reaches the system's drag or pasteboard.
import type { ItemID } from "@squurl/api/types";
import {
  App,
  type CardSize,
  type HostServices,
  type SampleSession,
  type UpdateState,
} from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import {
  type CoreClient,
  createCoreClient,
  inProcessTransport,
  type Transport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hooks: the person's library, each sample library made, and how many were closed. */
    __firstLaunch?: {
      real: MockLibrary;
      client: CoreClient;
      samples: MockLibrary[];
      closed: number;
      /** How many samples had been made when the host heard of the first frame; null before it. */
      madeAtFirstFrame: number | null;
      /** `lateThumbs`: the thumbnails are made, and the core says so. */
      makeThumbs?: () => void;
      /** `latePlace`: `app.info` answers, with a temporary place. */
      sayPlace?: () => void;
      /** The extension's Show in Squurl, as the Mac host sends it (`onShowItem`). */
      showItem?: (id: ItemID, open?: boolean) => void;
      /** The samples' core keeps its lists of saves back until `releaseSamples`, as on a busy Mac. */
      holdSamples?: () => void;
      releaseSamples?: () => void;
    };
  }
}

interface Setup {
  /** Saves already in the person's library. */
  items?: number;
  /** The host offers no samples (a browser, the site's demo, `--sample-library`). */
  noSamples?: boolean;
  /** The samples' core never starts. */
  failing?: boolean;
  /** An update is ready: its note sits at the rail's foot. */
  update?: boolean;
  /** The samples are the museum works with their pictures, as in the Mac app. */
  museum?: boolean;
  /** The card size the window starts at. */
  size?: CardSize;
  /** The library's order starts at Oldest First. */
  oldest?: boolean;
  /** Thumbnails are made only when a test says so (`makeThumbs`), as on a busy Mac. */
  lateThumbs?: boolean;
  /** A collection in the person's library, which holds nothing else. */
  collection?: boolean;
  /** Where the app runs from is said only when a test says so (`sayPlace`), after all else. */
  latePlace?: boolean;
  /** Steps on the page once it has settled; the screenshot waits for them. */
  drive?: () => Promise<void>;
}

const READY: UpdateState = {
  phase: "ready",
  reason: null,
  automatic: true,
  current: "1.0",
  available: "1.1",
  lastChecked: "2026-11-13T09:12:00.000Z",
  error: null,
  noteDismissed: false,
  updatedFrom: null,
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

const button = (words: string) =>
  until(() =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent === words,
    ),
  );

/** Opens the samples from the start and waits for their note and their cards. */
async function trySamples(): Promise<void> {
  (await button("Try the Sample Library")).click();
  await until(() => document.querySelector(".sq-shell-rail-foot [role='note']"));
  await frame();
  await until(settled);
}

/** Each museum work's picture by its source address, as the Mac app's sample session has it. */
const PICTURES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));

const FILES = new Set(PICTURES.values());

/** A picture for each generated picture, in its own color alone: small in git, the same each time. */
const flatUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const own = storyMediaUrl(item, use, size);
  if (own || !["image", "gif", "video"].includes(item.kind) || item.color === undefined) return own;
  const fill = `%23${item.color.toString(16).padStart(6, "0")}`;
  const box = `width='${item.width}' height='${item.height}'`;
  return `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' ${box}><rect ${box} fill='${fill}'/></svg>`;
};

/** The products' choice of file, from the workbench's copy. */
const museumUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const file = item.sourceUrl === undefined ? undefined : PICTURES.get(item.sourceUrl);
  return file === undefined ? undefined : samplePicture(file, use, size);
};

function FirstLaunchStory({
  items = 0,
  noSamples,
  failing,
  update,
  museum: works,
  size,
  oldest,
  collection,
  lateThumbs,
  latePlace,
  drive,
}: Setup): ReactElement {
  const [env] = useState(() => {
    // `lateThumbs` is a lateness of its own, inside the arrival: one more would be after it.
    const own = lateThumbs ? { pictures: false as const } : {};
    const real = new MockLibrary({ items, seed: 3, agentAccess: true, ...own });
    const core = inProcessTransport(real.connect());
    let thumbs = !lateThumbs;
    const unsaid: (() => void)[] = [];
    let sayPlace: () => void = () => {};
    const placeKnown = latePlace && new Promise<void>((said) => (sayPlace = said));
    if (latePlace) real.service.appInfo = { version: "1.0.0", transientPlace: "translocated" };
    const client = createCoreClient({
      ...core,
      send: async (request) => {
        if (request.command === "app.info") await placeKnown;
        return core.send(request);
      },
      subscribe: (handler) =>
        core.subscribe((event) => {
          handler(event);
          // As the core does: it says so once a save's size is known, and again for its thumbnail.
          if (!thumbs && event.event === "media.ready") unsaid.push(() => handler(event));
        }),
    });
    if (collection) void client.call("collections.create", { name: "Posters" });
    const hooks: NonNullable<Window["__firstLaunch"]> = {
      real,
      client,
      samples: [],
      closed: 0,
      madeAtFirstFrame: null,
    };
    hooks.makeThumbs = () => {
      thumbs = true;
      for (const say of unsaid.splice(0)) say();
    };
    hooks.sayPlace = () => sayPlace();
    let samplesMay: Promise<void> | undefined;
    hooks.holdSamples = () => {
      samplesMay = new Promise((may) => {
        hooks.releaseSamples = may;
      });
    };
    window.__firstLaunch = hooks;
    const sampleLibrary = (): SampleSession => {
      const library = works
        ? new MockLibrary({ library: museum, name: "Sample library" })
        : new MockLibrary({ items: 200, seed: 7, name: "Sample library" });
      hooks.samples.push(library);
      if (failing) library.locked = true;
      // As the Mac app's ended worker: once closed, nothing answers and no event comes.
      const core = inProcessTransport(library.connect());
      let ended = false;
      const transport: Transport = {
        send: async (request) => {
          if (request.command === "items.query") await samplesMay;
          return ended ? new Promise(() => {}) : core.send(request);
        },
        subscribe: (handler) =>
          core.subscribe((event) => {
            if (!ended) handler(event);
          }),
      };
      return {
        client: createCoreClient(transport),
        mediaUrl: works ? museumUrl : flatUrl,
        close: () => {
          ended = true;
          hooks.closed++;
        },
      };
    };
    // With the museum's pictures, a file added under a work's name shows that work.
    const added: HostServices["mediaUrl"] = (item, use, size) => {
      if (!thumbs && use === "card") return "./no-thumbnail-yet.webp";
      const work = item.fileName?.replace(/\.\w+$/, "") ?? "";
      return FILES.has(work) ? samplePicture(work, use, size) : storyMediaUrl(item, use, size);
    };
    const base: HostServices = {
      mediaUrl: works ? added : storyMediaUrl,
      ...(noSamples ? {} : { sampleLibrary }),
      firstFrame: () => {
        hooks.madeAtFirstFrame = hooks.samples.length;
      },
      onShowItem: (listener) => {
        hooks.showItem = (id, open = false) => listener(id, open);
        return () => {
          delete hooks.showItem;
        };
      },
    };
    const preferences = {
      ...(size ? { "grid.cardSize": JSON.stringify(size) } : {}),
      ...(oldest ? { "library.order": JSON.stringify("oldest") } : {}),
    };
    return { client, host: storyHost(base, false, preferences, update ? READY : undefined) };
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
      <App client={env.client} host={env.host} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
      {latePlace ? <span data-never-settles="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/First launch",
  component: FirstLaunchStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof FirstLaunchStory>;
type Story = StoryObj<typeof FirstLaunchStory>;

/** w1: the empty library, Squurl's mark and the three ways in. */
export const Empty: Story = {};

/** The same over the samples' real pictures, as the Mac app shows it (no baselines: SamplesMuseum). */
export const EmptyMuseum: Story = { args: { museum: true }, tags: ["no-snap"] };

/** Interaction tests: the start, on a Mac that is slow to make thumbnails. */
export const EmptyLateThumbs: Story = {
  args: { museum: true, lateThumbs: true },
  tags: ["no-snap"],
};

/** Interaction tests: the start, with where the app runs from not known yet. */
export const EmptyLatePlace: Story = { args: { latePlace: true }, tags: ["no-snap"] };

/** Nothing saved yet but a collection made: the sidebar stays, since it has something to show. */
export const EmptyWithCollection: Story = { args: { collection: true } };

/** The smallest window: the words, both ways and the button in view. */
export const EmptySmallest: Story = { tags: ["snap-width-720", "snap-height-500"] };

/** w4: files held over the empty library: the grid area's ink edge and the words by the pointer. */
export const DropOverEmpty: Story = {
  args: {
    drive: async () => {
      const area = await until(() => document.querySelector(".sq-shell-grid-area"));
      const dt = new DataTransfer();
      dt.items.add(
        new File([new Uint8Array([137, 80, 78, 71])], "poster.png", { type: "image/png" }),
      );
      const r = area.getBoundingClientRect();
      const at = { clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.66 };
      for (const type of ["dragenter", "dragover"]) {
        area.dispatchEvent(
          new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, ...at }),
        );
      }
      await until(() => document.querySelector(".sq-shell-drop-edge"));
    },
  },
};

/** w7: the samples open, the rail's marker grown into a note with Leave. */
export const SamplesOpen: Story = { args: { drive: trySamples } };

/** The sample note above the update note, which stays at the very foot. */
export const SamplesWithUpdate: Story = { args: { update: true, drive: trySamples } };

/** w9: a picture pasted while the samples are open went to the person's own library. */
export const SamplesAdded: Story = {
  args: {
    drive: async () => {
      await trySamples();
      const dt = new DataTransfer();
      dt.items.add(
        new File([new Uint8Array([137, 80, 78, 71])], "chair.png", { type: "image/png" }),
      );
      document.body.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
      await until(() => document.querySelector(".sq-toast"));
    },
  },
};

/** Interaction tests: the browser's form (no samples), and a samples core that never starts. */
export const NoSamples: Story = { args: { noSamples: true }, tags: ["no-snap"] };
export const Failing: Story = { args: { failing: true }, tags: ["no-snap"] };
export const WithSaves: Story = { args: { items: 12 }, tags: ["no-snap"] };
/** A library many windows tall that still loads in one page: a save shown must be scrolled to. */
export const ManySaves: Story = { args: { items: 400 }, tags: ["no-snap"] };
export const ManySavesOldest: Story = { args: { items: 400, oldest: true }, tags: ["no-snap"] };

/** Opens the museum work drawn from `file` in the focused view, as a double click does. */
async function openWork(file: string): Promise<void> {
  const source = museum.items.find((item) => item.file === file)?.sourceUrl;
  const library = window.__firstLaunch?.samples.at(-1);
  const row = [...(library?.tables.item.values() ?? [])].find((r) => r.sourceUrl === source);
  const ctl = await until(() => window.__squurlShell?.grid?.controller);
  const idx = ctl.rows.indexOf(row?.id as ItemID);
  // The samples may still put the focus on their first card, which scrolls back to it: this one is
  // gone to until it stands there with its record, as for a card a person can see.
  const card = await until(() => {
    const at = document.querySelector(`.sq-grid [data-idx='${idx}']`);
    if (!at) ctl.scrollToIndex(idx);
    return at && ctl.records?.get(row?.id as ItemID) ? at : null;
  });
  card.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await until(() => document.querySelector(".sq-morph[data-open] .sq-focus-count"));
  await until(() => document.querySelector<HTMLImageElement>(".sq-morph-image")?.complete);
  // One that is called off is over as well, and says so by rejecting.
  await Promise.allSettled(document.getAnimations().map((a) => a.finished));
}

/** Until every card's picture in view has loaded. */
const tryMuseumPictures = () =>
  until(() => {
    const pictures = [...document.querySelectorAll<HTMLImageElement>(".sq-grid-card > img")];
    return pictures.length > 0 && pictures.every((img) => img.complete);
  });

/** The museum samples drawn with their pictures loaded. */
async function tryMuseum(): Promise<void> {
  await trySamples();
  await tryMuseumPictures();
}

/**
 * A sample library as the Mac app opens it, on the museum pictures. Real
 * photographs would add large baselines to git, so these are left out of the matrix; the
 * interaction tests prove their states.
 */
export const SamplesMuseum: Story = {
  args: { museum: true, drive: tryMuseum },
  argTypes: { size: { control: "inline-radio", options: ["small", "medium", "large"] } },
  tags: ["no-snap"],
};

/** One of the museum set's collections. */
export const SamplesMuseumCollection: Story = {
  args: {
    museum: true,
    drive: async () => {
      await trySamples();
      const row = await until(() =>
        [...document.querySelectorAll<HTMLElement>(".sq-rail-row")].find((r) =>
          r.textContent?.includes("Woodblock prints"),
        ),
      );
      row.click();
      await frame();
      await until(settled);
      await tryMuseumPictures();
    },
  },
  tags: ["no-snap"],
};

/** The tallest work (468 by 1400) in the focused view. */
export const SamplesMuseumFocusTall: Story = {
  args: {
    museum: true,
    drive: async () => {
      await tryMuseum();
      await openWork("cma-122190");
    },
  },
  tags: ["no-snap"],
};

/** The widest work (1400 by 628) in the focused view. */
export const SamplesMuseumFocusWide: Story = {
  args: {
    museum: true,
    drive: async () => {
      await tryMuseum();
      await openWork("cma-164834");
    },
  },
  tags: ["no-snap"],
};
