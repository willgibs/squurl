// The app shell in each state, on the in-browser mock core. Lives in the workbench (an app), not
// in packages/app, because building a mock client means importing a transport.
import type { ItemsQueryResult } from "@squurl/api/types";
import { App, type HostPreferences, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { sampleHost } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences } from "./fakeHost.ts";
import { storyAgent } from "./storyAgent.ts";

declare global {
  interface Window {
    /** Test hooks: the mock library, a second client (an agent) on it, and the preferences. */
    __shellMock?: { library: MockLibrary; agent: CoreClient; preferences: HostPreferences };
    /** Test hook: mounts the app again on the same host, as after a restart. */
    __remountShell?: (() => void) | undefined;
    /** Test hook: the dates `openLibraryCopy` was called with (the damaged stories). */
    __openedCopies?: string[];
    /** Test hook: the host commands the failure screen called (the library-not-open stories). */
    __failureCalls?: string[];
    /** Test hook (`pages: "held"`): lets the grid's later pages through. */
    __releasePages?: () => void;
    /** Test hook (`pages: "held"`): each `firstFrame` call, with the grid's rows at that moment. */
    __firstFrames?: { screen: string; rows: number; total: number }[];
  }
}

interface Setup {
  items?: number;
  initial?: InitialState;
  /** The data is the sample library: the shell shows the marker. */
  sample?: boolean;
  /** "loading" never answers queries; "busy" refuses only the grid's page read (the error
   * state); "locked" refuses every call. */
  core?: "ok" | "loading" | "busy" | "locked" | "damaged";
  /** The library did not open for this reason: the Mac app's sentence and host (lane LO2). */
  failure?: Reason;
  /** With `core: "damaged"`: the copy's action is pressed, so the question shows. */
  confirm?: boolean;
  /** With `core: "damaged"`: what is known of the time since the copy, or a copy of just now. */
  since?: NonNullable<LibraryCopy["since"]> | "today" | undefined;
  /** Starting values for the preferences, kept in memory: `{ "grid.cardSize": '"large"' }`. */
  preferences?: Record<string, string>;
  /** "held": the grid's first page answers, its later pages wait for `__releasePages()`. */
  pages?: "held";
}

type LibraryCopy = Awaited<ReturnType<NonNullable<HostServices["libraryCopies"]>>>[number];

type Reason = NonNullable<
  Awaited<ReturnType<NonNullable<HostServices["libraryFailure"]>>>
>["reason"];

/** The Mac app's sentence for each reason (native LibraryOpenFailure), as the core answers it. */
const SENTENCES: Record<Reason, string> = {
  locked:
    "Your library is open in another copy of Squurl or in another tool. Close it there, then try again.",
  newer:
    "This library was last opened by a newer version of Squurl. Update Squurl to open it. Nothing in it was changed.",
  damaged:
    "Part of your library is damaged, so Squurl keeps it closed. Your files are still in its folder.",
  "linked-folder":
    "The “snapshots” folder in your library is a link to another place. Put a real folder there, then try again.",
  "not-a-library":
    "There is a folder where your library should be, but Squurl cannot read it as a library.",
  "not-ours":
    "This library holds something Squurl did not make, so Squurl did not open it. Nothing in it was changed.",
  "not-allowed":
    "Squurl is not allowed to use the folder that holds your library. Check the folder’s permissions in Finder, then try again.",
  "not-created": "Squurl could not make a library in your Pictures folder.",
  "disk-full":
    "The disk your library is on is full. Make some room on it, then try again. Your items are still in the library’s folder.",
  "read-only":
    "This library is on a disk that can only be read, and Squurl has to write to it. Copy the library to this Mac, then choose the copy.",
  other:
    "Your items are still in the library’s folder. Try again, or look at the folder in Finder.",
};

/** The client with the grid's later pages (a query with a cursor) held until released. */
function holdLaterPages(real: CoreClient): CoreClient {
  let release = () => {};
  const released = new Promise<void>((r) => {
    release = r;
  });
  window.__releasePages = release;
  const call = real.call as (c: string, ...a: unknown[]) => Promise<unknown>;
  return {
    ...real,
    call: ((command: string, ...args: unknown[]) =>
      command === "items.query" && (args[0] as { cursor?: string } | undefined)?.cursor
        ? released.then(() => call(command, ...args))
        : call(command, ...args)) as CoreClient["call"],
  };
}

/** Colours, and a PDF's page (`storyMediaUrl`): screenshots never wait on decoding. */
const plainHost: HostServices = { mediaUrl: storyMediaUrl };

function ShellStory({
  items = 60,
  initial,
  sample = false,
  core = "ok",
  preferences,
  pages,
  confirm = false,
  since,
  failure = core === "damaged" ? "damaged" : undefined,
}: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items, seed: 3, agentAccess: true }); // the story agent writes
    if (core === "locked" || core === "damaged" || failure) library.locked = true;
    let client: CoreClient = createCoreClient(inProcessTransport(library.connect()));
    if (failure) {
      // Every call is refused with the sentence the Mac app gives for this failure.
      const real = client;
      client = {
        ...real,
        call: ((...args: Parameters<CoreClient["call"]>) =>
          real.call(...args).catch((e: unknown) => {
            throw Object.assign(e as Error, { message: SENTENCES[failure] });
          })) as CoreClient["call"],
      };
    }
    if (core === "busy") {
      // The library opened; the grid's page read meets the core's busy refusal, as the real app
      // can: the mock's own refusal, from a locked library of its own for that one command.
      const real = client;
      const locked = new MockLibrary({ items: 0 });
      locked.locked = true;
      const busy = createCoreClient(inProcessTransport(locked.connect()));
      client = {
        subscribe: real.subscribe,
        onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
        // The grid reads pages; the sidebar's marks (4) and the Inbox count (1) read a few rows.
        call: ((command: string, ...args: unknown[]) =>
          (
            (command === "items.query" && ((args[0] as { limit?: number })?.limit ?? 5) > 4
              ? busy
              : real
            ).call as (c: string, ...a: unknown[]) => Promise<unknown>
          )(command, ...args)) as CoreClient["call"],
      };
    }
    if (core === "loading") {
      const real = client;
      client = {
        subscribe: real.subscribe,
        onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
        call: ((command: string, ...args: unknown[]) =>
          command === "items.query"
            ? new Promise<ItemsQueryResult>(() => {})
            : (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
                command,
                ...args,
              )) as CoreClient["call"],
      };
    }
    const held = pages === "held" ? holdLaterPages(client) : null;
    if (held) client = held;
    const agent = storyAgent(library);
    const kept = storyPreferences(preferences);
    window.__shellMock = { library, agent, preferences: kept };
    if (failure) {
      const opened: string[] = [];
      const calls: string[] = [];
      window.__openedCopies = opened;
      window.__failureCalls = calls;
      const host: HostServices = {
        ...plainHost,
        preferences: kept,
        libraryFailure: async () =>
          failure === "linked-folder"
            ? { reason: failure, folder: "snapshots" }
            : { reason: failure },
        // The Mac app quits once it has answered: the window stays busy until then.
        relaunch: async () => {
          calls.push("relaunch");
        },
        revealLibrary: async () => {
          calls.push("revealLibrary");
        },
      };
      if (core !== "damaged") return { client, host };
      return {
        client,
        host: {
          ...host,
          // The host's answer for a damaged library: one copy passes the check.
          libraryCopies: async () => [
            {
              date: since === "today" ? new Date().toISOString() : "2026-12-07T14:30:00Z",
              reason: "daily",
              ...(since && since !== "today" ? { since } : {}),
            },
          ],
          openLibraryCopy: async (date: string) => {
            opened.push(date);
          },
        } satisfies HostServices,
      };
    }
    if (held) {
      const seen: NonNullable<Window["__firstFrames"]> = [];
      window.__firstFrames = seen;
      const firstFrame = (screen: string) => {
        const grid = window.__squurlShell?.grid?.controller;
        seen.push({ screen, rows: grid?.rows.count ?? -1, total: grid?.total ?? -1 });
      };
      return { client, host: { ...plainHost, preferences: kept, firstFrame } };
    }
    if (!sample) return { client, host: { ...plainHost, preferences: kept } };
    const s = sampleHost(client, { noArt: true });
    return { client: s.client, host: { ...s.host, preferences: kept } };
  });
  const [mount, setMount] = useState(0);
  useEffect(() => {
    if (!confirm) return;
    const timer = setInterval(() => {
      const button = [
        ...document.querySelectorAll<HTMLButtonElement>(".sq-shell-state button"),
      ].find((b) => b.textContent?.startsWith("Open the Copy from"));
      if (!button) return;
      clearInterval(timer);
      button.click();
    }, 20);
    return () => clearInterval(timer);
  }, [confirm]);
  useEffect(() => {
    window.__remountShell = () => setMount((n) => n + 1);
    return () => {
      window.__remountShell = undefined;
    };
  }, []);
  const app = (
    <App
      key={mount}
      client={env.client}
      host={env.host}
      {...(initial ? { initial } : {})}
      // The busy core's grid tries its page again after 1, 2, 4, 8 and 16 ms rather than seconds,
      // so the error state shows at once instead of 31 s in.
      {...(core === "busy" ? { pageRetryMs: 1 } : {})}
    />
  );
  // Its queries never answer (or its later pages wait), so it never settles: the screenshot
  // helper takes it as it is.
  return core === "loading" || pages === "held" ? (
    <div data-never-settles="" style={{ display: "contents" }}>
      {app}
    </div>
  ) : (
    app
  );
}

export default {
  title: "App/Shell",
  component: ShellStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof ShellStory>;
type Story = StoryObj<typeof ShellStory>;

/** A library of 60 items under the rail and the toolbar. */
export const Populated: Story = { args: {} };
/** A new, empty library. */
export const Empty: Story = { args: { items: 0 } };
/** Layout pages have not arrived. */
export const Loading: Story = { args: { core: "loading" } };
/** A library of three layout pages whose later two wait: the first page is the first screen. */
export const FirstPage: Story = { args: { items: 5000, pages: "held" }, tags: ["no-snap"] };
/** Three items selected: the rings, the ticks and the selection bar. */
export const Selection: Story = { args: { initial: { select: 3 } } };
/** A search that matches nothing. */
export const NoResults: Story = { args: { initial: { search: "zzzz" } } };
/**
 * The library opened, and the grid's page read is refused: the library is busy. The error shows
 * once the grid's page retries give up, which the story makes take milliseconds.
 */
export const ErrorState: Story = { args: { core: "busy" } };
/** The sample library, marked as such at the foot of the rail. */
/** The library did not open (lane LO2): each failure's sentence and actions. */
export const NotOpenLocked: Story = { args: { failure: "locked" } };
export const NotOpenNewer: Story = { args: { failure: "newer" } };
export const NotOpenLinkedFolder: Story = { args: { failure: "linked-folder" } };
export const NotOpenNotALibrary: Story = { args: { failure: "not-a-library" } };
export const NotOpenNotOurs: Story = { args: { failure: "not-ours" } };
export const NotOpenNotAllowed: Story = { args: { failure: "not-allowed" } };
export const NotOpenDiskFull: Story = { args: { failure: "disk-full" } };
export const NotOpenReadOnly: Story = { args: { failure: "read-only" } };
export const NotOpenOther: Story = { args: { failure: "other" } };
/** A damaged library whose newest good copy is offered (lane SN1). */
export const DamagedWithCopy: Story = {
  args: { core: "damaged" },
  tags: ["snap-day-2026-12-25"],
};
/** The same where it is known what came in since that copy. */
export const DamagedSinceNone: Story = {
  args: { core: "damaged", since: { added: 0, files: 0 } },
  tags: ["no-snap"],
};
export const DamagedSinceOne: Story = {
  args: { core: "damaged", since: { added: 1, files: 1, folder: "originals/2026/12" } },
  tags: ["no-snap"],
};
export const DamagedSinceTwelve: Story = {
  args: { core: "damaged", since: { added: 12, files: 9, folder: "originals/2026/12" } },
  tags: ["snap-day-2026-12-25"],
};
export const DamagedToday: Story = {
  args: { core: "damaged", since: "today" },
  tags: ["no-snap"],
};

/** The question before that copy is opened. */
export const DamagedCopyQuestion: Story = {
  args: { core: "damaged", confirm: true },
  tags: ["snap-day-2026-12-25"],
};

export const SampleLibrary: Story = { args: { sample: true } };
/** For the interaction tests: a live library with sample media for added items. */
export const Playground: Story = { args: { items: 40, sample: true }, tags: ["no-snap"] };
