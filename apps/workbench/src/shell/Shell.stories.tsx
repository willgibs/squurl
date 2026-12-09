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
import { storyPreferences } from "./fakeHost.ts";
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
  }
}

interface Setup {
  items?: number;
  initial?: InitialState;
  /** The data is the sample library: the shell shows the marker. */
  sample?: boolean;
  /** "loading" never answers queries; "locked" refuses every call (the error state). */
  core?: "ok" | "loading" | "locked" | "damaged";
  /** The library did not open for this reason: the Mac app's sentence and host (lane LO2). */
  failure?: Reason;
  /** With `core: "damaged"`: the copy's action is pressed, so the question shows. */
  confirm?: boolean;
  /** Starting values for the preferences, kept in memory: `{ "grid.cardSize": '"large"' }`. */
  preferences?: Record<string, string>;
}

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
    "Part of your library is damaged, so Squurl didn’t open it. Your saves are still in its folder.",
  "linked-folder":
    "Squurl didn’t open your library because its “snapshots” folder is a link to another place. Put a real folder there, then try again.",
  "not-a-library":
    "There is a folder where your library should be, but Squurl can’t read it as a library.",
  "not-allowed":
    "Squurl isn’t allowed to use the folder that holds your library. Check the folder’s permissions in Finder, then try again.",
  "not-created": "Squurl couldn’t make a library in your Pictures folder.",
  other: "Squurl couldn’t open your library. Your saves are still in its folder.",
};

/** Colour placeholders only, so screenshots do not wait on image decoding. */
const plainHost: HostServices = { mediaUrl: () => undefined };

function ShellStory({
  items = 60,
  initial,
  sample = false,
  core = "ok",
  preferences,
  confirm = false,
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
          libraryCopies: async () => [{ date: "2026-12-07T14:30:00Z", reason: "daily" }],
          openLibraryCopy: async (date: string) => {
            opened.push(date);
          },
        } satisfies HostServices,
      };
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
    <App key={mount} client={env.client} host={env.host} {...(initial ? { initial } : {})} />
  );
  // Its queries never answer, so it never settles: the screenshot helper takes it as it is.
  return core === "loading" ? (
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
/** Three items selected: the rings, the ticks and the selection bar. */
export const Selection: Story = { args: { initial: { select: 3 } } };
/** A search that matches nothing. */
export const NoResults: Story = { args: { initial: { search: "zzzz" } } };
/** The core refuses every call. */
export const ErrorState: Story = { args: { core: "locked" } };
/** The sample library, marked as such at the foot of the rail. */
/** The library did not open (lane LO2): each failure's sentence and actions. */
export const NotOpenLocked: Story = { args: { failure: "locked" } };
export const NotOpenNewer: Story = { args: { failure: "newer" } };
export const NotOpenLinkedFolder: Story = { args: { failure: "linked-folder" } };
export const NotOpenNotALibrary: Story = { args: { failure: "not-a-library" } };
export const NotOpenNotAllowed: Story = { args: { failure: "not-allowed" } };
export const NotOpenOther: Story = { args: { failure: "other" } };
/** A damaged library whose newest good copy is offered (lane SN1). */
export const DamagedWithCopy: Story = { args: { core: "damaged" } };

/** The question before that copy is opened. */
export const DamagedCopyQuestion: Story = { args: { core: "damaged", confirm: true } };

export const SampleLibrary: Story = { args: { sample: true } };
/** For the interaction tests: a live library with sample media for added items. */
export const Playground: Story = { args: { items: 40, sample: true }, tags: ["no-snap"] };
