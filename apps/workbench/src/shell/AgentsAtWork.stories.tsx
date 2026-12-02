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
      /** Every command the window sent, in order. */
      calls: () => string[];
      /** A slow core on demand: the window's next calls of a command wait for `release`. */
      hold: (command: string) => void;
      release: (command: string) => void;
      /** The library's history, newest first. */
      history: () => Promise<{ command: string; undone: boolean }[]>;
    };
  }
}

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 10, 30, 21, 40);

interface Drive {
  app: (name: string) => CoreClient;
  /** The window's own client: what it reads is not an agent's, so it is in no row. */
  own: CoreClient;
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
    const real = createCoreClient(inProcessTransport(library.connect()));
    const calls: string[] = [];
    const holding = new Map<string, (() => void)[]>();
    const client: CoreClient = {
      subscribe: (handler) => real.subscribe(handler),
      call: (async (command: string, ...args: unknown[]) => {
        calls.push(command);
        const waiting = holding.get(command);
        if (waiting) await new Promise<void>((resolve) => waiting.push(resolve));
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
    };
    window.__agentsMock = {
      library,
      app,
      close: (name) => conns.get(name)?.close(),
      calls: () => [...calls],
      hold: (command) => holding.set(command, []),
      release: (command) => {
        const waiting = holding.get(command) ?? [];
        holding.delete(command);
        for (const resolve of waiting) resolve();
      },
      history: async () =>
        (await real.call("history.list", {})).activities.map((a) => ({
          command: a.command,
          undone: a.undoneBy !== undefined,
        })),
    };
    // A still clock: it moves only when the story says, and runs the timers then due.
    let t = NOW;
    type Timer = { due: number; fn: () => void };
    const timers = new Set<Timer>();
    const clock: AgentClock = {
      now: () => t,
      setTimeout: (fn, ms) => {
        const timer = { due: t + ms, fn };
        timers.add(timer);
        return timer;
      },
      clearTimeout: (timer) => {
        timers.delete(timer as Timer);
      },
    };
    const host: HostServices = { mediaUrl: () => undefined };
    return {
      client,
      host,
      app,
      clock: live ? undefined : clock,
      at: (minutesAgo: number) => {
        t = NOW - minutesAgo * MINUTE;
        for (const timer of [...timers]) {
          if (timer.due > t) continue;
          timers.delete(timer);
          timer.fn();
        }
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
      await drive?.({ app: env.app, own: env.client, at: env.at, items: rows.map((r) => r[0]) });
      env.at(0);
      if (open) {
        (
          await until(() =>
            document.querySelector<HTMLElement>("#sq-agents-capsule, #sq-agents-acorn"),
          )
        ).click();
        const row = await until(() => document.querySelector<HTMLElement>(".sq-shell-agents-row"));
        if (open === "hover") row.dataset.preview = "hover";
        // A read's row waits for the history's words: every row is there once they are read.
        await until(() => document.querySelectorAll(".sq-shell-agents-row").length >= 5);
        // Opened as by a pointer: the focus the popover takes shows no ring.
        const inside = await until(() => {
          const at = document.activeElement;
          return at instanceof HTMLElement && at.closest(".sq-shell-agents-pop") ? at : null;
        });
        inside.blur();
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

/** An app tags items; a still clock keeps it working. */
const tagsBy =
  (name: string) =>
  async ({ app, items }: Drive) => {
    await app(name).call("tags.add", { itemIds: items.slice(0, 8), name: "serif" });
  };
const tagging = tagsBy("Claude Desktop");
/** As long as a name the Agents page shows whole: 40 characters. */
const LONG = "Moodboard Research Assistant for Studios";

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
/** A narrower window: the search at its least (200 px) and the app's name cut. */
export const WorkingNarrow: Story = { ...Working, tags: ["snap-width-1095"] };
/** 40 px narrower than the least window the capsule shows in: the acorn with its dot (w4). */
export const WorkingFolded: Story = { ...Working, tags: ["snap-width-1024"] };
/** A 40-character name: the capsule stops at 280 px and the name gives. */
export const LongName: Story = { args: { connected: [LONG], drive: tagsBy(LONG) } };
/** w5: agents are paused: the pause mark. */
export const Paused: Story = { args: { connected: ["Claude Desktop"], paused: true } };

/**
 * w6: five things done, the newest first; the first row hovered shows Undo, Cursor's search none.
 */
const fiveThings = async ({ app, own, at, items }: Drive) => {
  const claude = app("Claude Desktop");
  at(9);
  await claude.call("items.trash", { ids: items.slice(20, 22) });
  at(6);
  await app("Cursor").call("items.query", { filter: { text: "orange poster" } });
  at(2);
  await claude.call("tags.add", { itemIds: items.slice(0, 8), name: "serif" });
  at(1);
  await claude.call("collections.create", { name: "Brutalist type" });
  at(0);
  const { collections } = await own.call("collections.list", {});
  const interiors = collections.find((c) => c.name === "Interiors");
  if (!interiors) throw new Error("The sample library has no Interiors");
  // Twelve the sample does not already keep there, as the board says "Added 12 items".
  const there = await own.call("items.query", { filter: { collectionIds: [interiors.id] } });
  const kept = new Set(there.rows.map((r) => r[0]));
  const twelve = items.filter((id) => !kept.has(id)).slice(0, 12);
  await claude.call("collections.addItems", { id: interiors.id, itemIds: twelve });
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
/** For the interaction tests: the real clock; tests connect apps with `__agentsMock.app(name)`. */
export const Live: Story = { args: { live: true }, tags: ["no-snap"] };
