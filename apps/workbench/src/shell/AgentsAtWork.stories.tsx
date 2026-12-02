// The toolbar's acorn while agent apps are connected, working or paused, and the popover a click
// on it opens (round 12, board 1, option A), on the in-browser mock core. A still clock keeps a
// working app working and each row its age, so the pictures hold; the Live story uses the real
// clock for the interaction tests.
import type { ItemID } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { AgentClock } from "@squurl/data";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";

declare global {
  interface Window {
    /** Test hooks: the mock library and the agent apps on it, by name. */
    __agentsMock?: {
      library: MockLibrary;
      app: (name: string) => CoreClient;
      close: (name: string) => void;
    };
  }
}

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 10, 30, 21, 40);

interface Drive {
  app: (name: string) => CoreClient;
  /** Moves the still clock: what an app does next was received this long before the picture. */
  at: (minutesAgo: number) => void;
  items: ItemID[];
}

interface Setup {
  /** Apps paired and connected before the window opens. */
  connected?: string[];
  paused?: boolean;
  /** What the apps do once the window is open. */
  drive?: (d: Drive) => Promise<void>;
  /** Opens the popover once the apps are done; "hover" also hovers its first row. */
  open?: boolean | "hover";
  /** The real clock (interaction tests), not the still one. */
  live?: boolean;
}

const frame = () => new Promise((r) => requestAnimationFrame(r));
async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const v = get();
    if (v) return v;
    await frame();
  }
}

function AgentsStory({ connected = [], paused = false, drive, open, live }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    const conns = new Map<string, ReturnType<MockLibrary["connect"]>>();
    const app = (name: string) => {
      let c = conns.get(name);
      if (!c) {
        c = library.connect({ kind: "agent", name, scopes: ["read", "add", "organize"] });
        conns.set(name, c);
      }
      return createCoreClient(inProcessTransport(c));
    };
    for (const name of connected) app(name);
    library.service.agentsPaused = paused;
    window.__agentsMock = { library, app, close: (name) => conns.get(name)?.close() };
    let t = NOW;
    const clock: AgentClock = { now: () => t, setTimeout: () => 0, clearTimeout: () => {} };
    const host: HostServices = { mediaUrl: () => undefined };
    return {
      client: createCoreClient(inProcessTransport(library.connect())),
      host,
      app,
      clock: live ? undefined : clock,
      at: (minutesAgo: number) => {
        t = NOW - minutesAgo * MINUTE;
      },
    };
  });
  const [driving, setDriving] = useState(!!(drive || open));
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (!drive && !open) return;
    void (async () => {
      await until(() => document.querySelector(".sq-grid-card"));
      const { rows } = await env.client.call("items.query", {});
      await drive?.({ app: env.app, at: env.at, items: rows.map((r) => r[0]) });
      env.at(0);
      if (open) {
        (
          await until(() =>
            document.querySelector<HTMLElement>("#sq-agents-capsule, #sq-agents-acorn"),
          )
        ).click();
        const row = await until(() => document.querySelector<HTMLElement>(".sq-shell-agents-row"));
        if (open === "hover") row.dataset.preview = "hover";
        (document.activeElement as HTMLElement | null)?.blur();
      }
      await frame();
      setDriving(false);
    })();
  }, []);
  return (
    <div style={{ display: "contents" }}>
      <App
        client={env.client}
        host={env.host}
        {...(env.clock ? { agents: { clock: env.clock } } : {})}
      />
      {/* Keeps the screenshot waiting until the apps are done. */}
      {driving ? <span data-settling="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Agents at work",
  component: AgentsStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof AgentsStory>;
type Story = StoryObj<typeof AgentsStory>;

/** Claude Desktop tags items, then collects them; a still clock keeps it working. */
const tagging = async ({ app, items }: Drive) => {
  await app("Claude Desktop").call("tags.add", { itemIds: items.slice(0, 8), names: ["serif"] });
};

/** w4: an app is connected and nothing is happening: an ink dot on the acorn. */
export const Connected: Story = { args: { connected: ["Claude Desktop"] } };
/** w1: one app at work: the agent capsule, and the search capsule gives up width. */
export const Working: Story = { args: { connected: ["Claude Desktop"], drive: tagging } };
/** w3: two apps at work: their letter tiles stack and the words count them. */
export const TwoWorking: Story = {
  args: {
    connected: ["Claude Desktop", "Cursor"],
    drive: async (d) => {
      await tagging(d);
      await d.app("Cursor").call("items.query", {});
    },
  },
};
/** w5: agents are paused: the pause mark. */
export const Paused: Story = { args: { connected: ["Claude Desktop"], paused: true } };

/** w6: five things done, the newest first; the first row hovered shows Undo. */
const fiveThings = async ({ app, at, items }: Drive) => {
  const claude = app("Claude Desktop");
  at(9);
  await claude.call("items.trash", { ids: items.slice(20, 22) });
  at(6);
  await app("Cursor").call("items.query", {});
  at(2);
  await claude.call("tags.add", { itemIds: items.slice(0, 8), names: ["serif"] });
  at(1);
  const made = await claude.call("collections.create", { name: "Brutalist type" });
  at(0.5);
  await claude.call("items.hide", { ids: items.slice(30, 31) });
  at(0);
  await claude.call("collections.addItems", {
    id: made.collection.id,
    itemIds: items.slice(0, 12),
  });
};
export const Popover: Story = {
  args: { connected: ["Claude Desktop", "Cursor"], drive: fiveThings, open: "hover" },
};
/** The popover while paused: Resume all, and what the apps did before. */
export const PopoverPaused: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: async (d) => {
      await fiveThings(d);
      // Paused the way a person pauses: the capsule's Pause.
      (
        await until(() =>
          document.querySelector<HTMLElement>(".sq-agent-capsule [aria-label='Pause']"),
        )
      ).click();
      await until(() => document.querySelector(".sq-shell-acorn-paused"));
    },
    open: true,
  },
};
/** The smallest window the app allows (640 × 420) with the agent capsule. */
export const SmallestWindow: Story = {
  args: { connected: ["Claude Desktop"], drive: tagging },
  tags: ["snap-smallest"],
};
/** For the interaction tests: the real clock; tests connect apps with `__agentsMock.app(name)`. */
export const Live: Story = { args: { live: true }, tags: ["no-snap"] };
