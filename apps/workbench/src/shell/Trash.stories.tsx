// The Trash (board R11-1, A, as chosen): its line with Empty Trash…, a card's days left on hover,
// the selection bar, both questions, the card menu, the toast and the empty Trash. Thirteen items
// wait in the Trash; those the story moved there have 12 days left (the page reads the real clock,
// so the mock's clock is set to match it).
import type { ItemID, LayoutRow } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hooks: the story's library, the commands the page sent, a slow or refusing core. */
    __trashMock?: {
      library: MockLibrary;
      /** The items the story moved to the Trash (12 days left). */
      moved: ItemID[];
      calls: string[];
      /** A command whose calls wait until `release()`. */
      hold: string | null;
      release(): void;
      /**
       * Deletes this many of the Trash forever while `items.emptyTrash` is held, as the core does
       * a large one in parts; its answer counts them.
       */
      part(count: number): Promise<void>;
      /** A command the mock refuses, as it refuses a client without the destroy scope. */
      refuse: string | null;
      /**
       * A command that fails with this message, as a core that could not do it says why; `gone`
       * are the items it had deleted by then.
       */
      fail: { command: string; message: string; gone?: ItemID[] } | null;
    };
  }
}

const DAY = 86_400_000;
// The items the story trashes were trashed 18 days ago (an hour more, so the mock's own clock
// steps cannot tip it): 12 days left.
const AGO = 18 * DAY + 3_600_000;
const IN_TRASH = 13;

interface Setup {
  initial?: InitialState;
  /** How many items the Trash holds, when not `IN_TRASH`. */
  inTrash?: number;
  /** An agent of this name moves the story's items to the Trash (board R13-2 w1), not the person. */
  agent?: string;
  /** Steps on the core before the app mounts, after the Trash is filled. */
  prepare?: (client: CoreClient) => Promise<void>;
  /** Steps on the page once it has settled; the screenshot waits for them. */
  drive?: () => Promise<void>;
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

/** The card of an item the story moved to the Trash: the first, or the first with a link. */
function movedCard(link = false): HTMLElement | null {
  const ctl = window.__squurlShell?.grid?.controller;
  const moved = new Set(window.__trashMock?.moved ?? []);
  if (!ctl) return null;
  for (let i = 0; i < ctl.rows.count; i++) {
    const rec = ctl.record(i);
    if (!moved.has(ctl.rows.idAt(i)) || !rec || (link && rec.kind !== "url")) continue;
    return document.querySelector<HTMLElement>(`.sq-shell-grid [data-idx="${i}"]`);
  }
  return null;
}

/** Shows a card's hover state, as the recipes' stories do. */
const hover = (card: HTMLElement) => {
  card.dataset.preview = "hover";
};

async function fill(
  client: CoreClient,
  library: MockLibrary,
  agent: string | undefined,
  inTrash: number,
): Promise<ItemID[]> {
  const { trashCount } = await client.call("library.info");
  const { rows } = await client.call("items.query", { filter: {}, sort: "newest", limit: 5000 });
  const ids = rows.map((r: LayoutRow) => r[0] as ItemID);
  // One link among them, for the card menu's Copy link address.
  const links = await client.call("items.query", { filter: { kinds: ["url"] }, sort: "newest" });
  const link = links.rows[0]?.[0] as ItemID | undefined;
  const moved = [...(link ? [link] : []), ...ids.filter((id) => id !== link)].slice(
    0,
    Math.max(0, inTrash - trashCount),
  );
  // The agent leaves once it has moved them, as an app that finished its work does.
  const session = agent ? library.connect({ name: agent, kind: "agent" }) : null;
  const mover = session ? createCoreClient(inProcessTransport(session)) : client;
  await mover.call("items.trash", { ids: moved });
  session?.close();
  library.advanceClock(AGO);
  return moved;
}

function TrashStory({ initial, agent, inTrash = IN_TRASH, prepare, drive }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({
      items: Math.max(60, inTrash + 40),
      seed: 3,
      agentAccess: true,
      startTime: Date.now() - AGO,
    });
    const real = createCoreClient(inProcessTransport(library.connect()));
    // The same app, without the scope that deletes forever: the mock's own refusal.
    const refusing = createCoreClient(
      inProcessTransport(
        library.connect({ scopes: ["read", "add", "organize", "canvas", "settings"] }),
      ),
    );
    const held: (() => void)[] = [];
    let parted = 0;
    const hooks = {
      library,
      moved: [] as ItemID[],
      calls: [] as string[],
      hold: null as string | null,
      release() {
        hooks.hold = null;
        for (const go of held.splice(0)) go();
      },
      async part(count: number) {
        const { rows } = await real.call("items.query", {
          filter: { scope: "trash" },
          limit: count,
        });
        const ids = rows.map((r) => r[0]);
        parted += (await real.call("items.deleteForever", { ids })).deleted;
      },
      refuse: null as string | null,
      fail: null as { command: string; message: string; gone?: ItemID[] } | null,
    };
    window.__trashMock = hooks;
    type Call = (c: string, ...a: unknown[]) => Promise<unknown>;
    const client: CoreClient = {
      call: ((command: string, ...args: unknown[]) => {
        hooks.calls.push(command);
        const go = async () => {
          if (hooks.fail?.command === command) {
            const { message, gone } = hooks.fail;
            if (gone) await real.call("items.deleteForever", { ids: gone });
            throw Object.assign(new Error(message), { code: "INTERNAL" });
          }
          const core = hooks.refuse === command ? refusing : real;
          const answer = await (core.call as Call)(command, ...args);
          if (command !== "items.emptyTrash" || parted === 0) return answer;
          const { deleted } = answer as { deleted: number };
          return { ...(answer as object), deleted: deleted + parted };
        };
        if (hooks.hold === command)
          return new Promise<unknown>((done, fail) => held.push(() => void go().then(done, fail)));
        return go();
      }) as CoreClient["call"],
      subscribe: (h) => real.subscribe(h),
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    };
    const host: HostServices = { mediaUrl: storyMediaUrl, preferences: storyPreferences() };
    return { library, real, client, host, hooks };
  });
  const [ready, setReady] = useState(false);
  const [driving, setDriving] = useState(!!drive);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    void (async () => {
      env.hooks.moved = await fill(env.real, env.library, agent, inTrash);
      await prepare?.(env.real);
      env.hooks.calls.length = 0;
      setReady(true);
    })();
  }, []);
  useEffect(() => {
    if (!ready || !drive) return;
    void (async () => {
      await until(settled);
      await drive();
      await frame();
      setDriving(false);
    })();
  }, [ready, drive]);

  if (!ready) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={{ view: "trash", ...initial }} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Trash",
  component: TrashStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof TrashStory>;
type Story = StoryObj<typeof TrashStory>;

/** w1: the line under the toolbar with Empty Trash…, and nothing on the cards at rest. */
export const Open: Story = { args: {} };

/** w1: a card shows its days left on hover. */
export const DaysLeft: Story = {
  args: { drive: async () => hover(await until(() => movedCard())) },
};

/** Board R13-2 w1: an agent moved the card there; its caption names the app over the days left. */
export const MovedByAnApp: Story = {
  args: { agent: "Claude Desktop", drive: async () => hover(await until(() => movedCard())) },
};

/** NOT DRAWN: the two lines on a card in the window at its smallest. */
export const MovedByAnAppSmallest: Story = {
  ...MovedByAnApp,
  tags: ["snap-width-720", "snap-height-500"],
};

/** NOT DRAWN: a name of 120 characters is cut with an ellipsis, as the days never are. */
export const MovedByAnAppLongName: Story = {
  args: {
    agent: `Claude Desktop ${"with a very long name ".repeat(6)}`.slice(0, 120),
    drive: async () => hover(await until(() => movedCard())),
  },
};

/** w3: three selected; the bar offers Restore and Delete Forever…. */
export const Selection: Story = {
  args: {
    initial: { select: 3 },
    drive: async () => hover(await until(() => movedCard())),
  },
};

const pressInBar = async (name: string) => {
  const bar = await until(() => document.querySelector(".sq-shell-selection[data-open]"));
  const button = await until(() =>
    [...bar.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name),
  );
  button.click();
  await until(() => document.querySelector("[role='dialog'] .sq-shell-confirm-note"));
};

/** w4: the question for a selection of three. */
export const DeleteQuestion: Story = {
  args: { initial: { select: 3 }, drive: () => pressInBar("Delete Forever…") },
};

const emptyTrash = async () => {
  const button = await until(() =>
    [...document.querySelectorAll<HTMLButtonElement>(".sq-shell-view-line button")].find(
      (b) => b.textContent === "Empty Trash…",
    ),
  );
  button.click();
  await until(() => document.querySelector("[role='dialog'] .sq-shell-confirm-note"));
};

/** w5: the question for Empty Trash…. */
export const EmptyQuestion: Story = { args: { drive: emptyTrash } };

/** w6: a card's menu in the Trash, on an item with a link. */
export const CardMenu: Story = {
  args: {
    drive: async () => {
      const card = await until(() => movedCard(true));
      const box = card.getBoundingClientRect();
      card.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: box.x + 64,
          clientY: box.y + 40,
        }),
      );
      await until(() => document.querySelector("[role='menu']"));
    },
  },
};

/** w7: the empty Trash. */
export const Empty: Story = {
  args: {
    prepare: async (client) => {
      await client.call("items.emptyTrash", {});
    },
  },
};

const confirmEmpty = async () => {
  await emptyTrash();
  const action = await until(() =>
    [...document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].find(
      (b) => b.textContent === "Empty Trash",
    ),
  );
  action.click();
};

/** A Trash of thousands is being emptied: its line counts down, and the items leave as they go. */
export const Emptying: Story = {
  args: {
    inTrash: 3000,
    drive: async () => {
      const mock = window.__trashMock;
      if (mock) mock.hold = "items.emptyTrash";
      await confirmEmpty();
      await until(() => document.querySelector(".sq-shell-deleting"));
      await mock?.part(1160);
      await until(() =>
        document.querySelector(".sq-shell-deleting")?.textContent?.includes("1,840"),
      );
      await until(() => window.__squurlShell?.grid?.controller?.rows.count === 1840);
      await until(() => !document.querySelector(".sq-shell-confirm"));
    },
  },
};

/** w9: after Empty Trash, the toast with the count and no Undo, and the empty Trash. */
export const AfterEmptying: Story = {
  args: {
    drive: async () => {
      await confirmEmpty();
      await until(() => document.querySelector(".sq-toast"));
      await until(() => !document.querySelector(".sq-shell-confirm"));
    },
  },
};
