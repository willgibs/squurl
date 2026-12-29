// The toolbar's agents button while agent apps are connected, working or paused, or none is, and the
// popover a click on it opens (round 12, board 1, option A), on the in-browser mock core. A still clock keeps a
// working app working and each row its age, so the pictures hold; the Live story uses the real
// clock for the interaction tests.
import type { AgentAppSetup, ItemID } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { AgentClock } from "@squurl/data";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { drawnIcon } from "./drawnIcons.ts";
import { storyMediaUrl } from "./fakeHost.ts";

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
/** Which app one is, where it is known; any other is one by its name alone, as a program is. */
const KNOWN: Record<string, AgentAppSetup> = { "Claude Desktop": "claude_desktop" };

interface Drive {
  app: (name: string) => CoreClient;
  /** The app has quit: it stays paired. */
  close: (name: string) => void;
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
  /** Agents are off, as in a new library. */
  off?: boolean;
  /** What the apps do once the window is open. */
  drive?: (d: Drive) => Promise<void>;
  /** Opens the popover once the apps are done; "hover" also hovers its first row, "bare" waits for none. */
  open?: boolean | "hover" | "bare";
  /** How many items the library has. */
  size?: number;
  /** The real clock (interaction tests), not the still one. */
  live?: boolean;
  /** The host has the icons of the apps it knows. */
  icons?: boolean;
}

const frame = () => new Promise((r) => requestAnimationFrame(r));
async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const v = get();
    if (v) return v;
    await frame();
  }
}

function AgentsStory({
  connected = [],
  paused = false,
  off = false,
  drive,
  open,
  live,
  size = 60,
  icons = false,
}: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: size, seed: 3, agentAccess: !off });
    const conns = new Map<string, ReturnType<MockLibrary["connect"]>>();
    const app = (name: string) => {
      let c = conns.get(name);
      if (!c) {
        c = library.connect({
          kind: "agent",
          name,
          scopes: ["read", "add", "organize", "canvas"],
          ...(KNOWN[name] ? { app: KNOWN[name] } : {}),
        });
        conns.set(name, c);
      }
      return createCoreClient(inProcessTransport(c));
    };
    const close = (name: string) => conns.get(name)?.close();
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
      close,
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
    const host: HostServices = {
      mediaUrl: storyMediaUrl,
      ...(icons ? { appIcon: drawnIcon } : {}),
    };
    return {
      client,
      host,
      app,
      close,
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
      // The window whole: what an app does at a time is told of with that time.
      await until(() => document.querySelector(".sq-shell:not([data-settling]) .sq-grid-card"));
      const { rows } = await env.client.call("items.query", {});
      const items = rows.map((r) => r[0]);
      await drive?.({ app: env.app, close: env.close, own: env.client, at: env.at, items });
      env.at(0);
      if (open) {
        (
          await until(() =>
            document.querySelector<HTMLElement>("#sq-agents-capsule, #sq-agents-button"),
          )
        ).click();
        if (open === "bare") await until(() => document.querySelector(".sq-shell-agents-idle"));
        else {
          const row = await until(() =>
            document.querySelector<HTMLElement>(".sq-shell-agents-row"),
          );
          if (open === "hover") row.dataset.preview = "hover";
          // A read's row waits for the history's words: every row is there once they are read.
          await until(() => document.querySelectorAll(".sq-shell-agents-row").length >= 5);
        }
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

/** w4: an app is connected and nothing is happening: an ink dot on the agents button. */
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
export const WorkingNarrow: Story = { ...Working, tags: ["snap-width-1021"] };
/** 40 px narrower than the least window the capsule shows in: the agents button with its dot (w4). */
export const WorkingFolded: Story = { ...Working, tags: ["snap-width-951"] };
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
/** One with its own icon, as on the Agents page, and one there is none for, which has its letter. */
export const Popover: Story = {
  args: { connected: ["Claude Desktop", "Cursor"], drive: fiveThings, open: "hover", icons: true },
};
/** Round 15: twelve apps at the smallest window; the apps and "Recent activity" scroll between the head
 * and the foot, which stay. */
export const PopoverTwelveApps: Story = {
  tags: ["snap-width-720", "snap-height-500"],
  args: {
    connected: [
      "Claude Desktop",
      "Cursor",
      "Zed",
      "Windsurf",
      "Raycast",
      "Codex",
      "Goose",
      "Cline",
      "Warp",
      "Continue",
      "Aider",
      "Kiro",
    ],
    drive: fiveThings,
    open: true,
  },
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
      await until(() => document.querySelector(".sq-shell-agents-button-paused"));
    },
    open: true,
  },
};
/** No app is connected, nor was one ever paired: that, and the way to connect one. */
export const PopoverNoApps: Story = { args: { open: "bare" } };
/** Agents were turned off after an app had been paired. */
export const PopoverOff: Story = {
  args: {
    off: true,
    connected: ["Claude Desktop"],
    drive: async (d) => d.close("Claude Desktop"),
    open: "bare",
  },
};
/** Agents are off, as a new library has them: nothing in the toolbar says a word of them. */
export const Off: Story = { args: { off: true } };
/** A paired app that is not running, with a long name, before it did anything. */
export const PopoverNotConnected: Story = {
  args: { connected: [LONG], drive: async (d) => d.close(LONG), open: "bare" },
};
/** At the smallest window, both apps gone: what they did stays, with Undo, and Activity has the rest. */
export const PopoverAppsGone: Story = {
  tags: ["snap-width-720", "snap-height-500"],
  args: {
    connected: ["Claude Desktop", "Cursor"],
    drive: async (d) => {
      await fiveThings(d);
      d.close("Claude Desktop");
      d.close("Cursor");
      // The capsule fades out.
      await until(() => (document.querySelector("#sq-agents-capsule") ? null : true));
    },
    open: true,
  },
};
/** The sample's Interiors, and twelve saves it does not keep yet ("added 12 items"). */
async function interiors({ own, items }: Drive) {
  const { collections } = await own.call("collections.list", {});
  const found = collections.find((c) => c.name === "Interiors");
  if (!found) throw new Error("The sample library has no Interiors");
  const there = await own.call("items.query", { filter: { collectionIds: [found.id] } });
  const kept = new Set(there.rows.map((r) => r[0]));
  return { id: found.id, twelve: items.filter((id) => !kept.has(id)).slice(0, 12) };
}
/** An app adds twelve saves to Interiors a minute before the picture. */
const addsTo = (name: string, later?: (d: Drive) => Promise<void>) => async (d: Drive) => {
  const { id, twelve } = await interiors(d);
  d.at(1);
  await d.app(name).call("collections.addItems", { id, itemIds: twelve });
  await later?.(d);
};
/** Opens a collection from the rail, as a person clicks its row, once the app has stopped. */
const opens = (name: string) => async (d: Drive) => {
  d.at(0);
  const row = await until(() =>
    [...document.querySelectorAll<HTMLElement>(".sq-shell-rail a")].find(
      (a) => a.querySelector(".sq-shell-rail-name, .sq-rail-label")?.textContent === name,
    ),
  );
  row.click();
  await until(() => document.querySelector(".sq-shell-collection-line"));
  await until(() => document.querySelector(".sq-grid-card"));
};
/** Clicks a button of the collection's line, as a person does, and waits for the page to settle. */
const clicksOnLine = (label: string) => async () => {
  const button = await until(() =>
    [...document.querySelectorAll<HTMLButtonElement>(".sq-shell-view-line button")].find(
      (b) => b.textContent === label,
    ),
  );
  button.click();
};
/** Every character a name must not use against the sentence: an override, controls, 112 letters. */
const HOSTILE = `${String.fromCodePoint(0x202e)}Moodboard${String.fromCodePoint(0x0007, 0x200b)} ${"Research ".repeat(11)}`;

/** w7: an app adds to Interiors and still works: the Ember dot on its row. */
export const CollectionWorking: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: async (d) => {
      const { id, twelve } = await interiors(d);
      // Its last command was just now, so it still works at the picture's time.
      d.at(0);
      await d.app("Claude Desktop").call("collections.addItems", { id, itemIds: twelve });
    },
  },
};
/** w8: the app has stopped: the dot turns neutral and stays until Interiors is opened. */
export const CollectionChanged: Story = {
  args: { connected: ["Claude Desktop"], drive: addsTo("Claude Desktop") },
};
/** w9: Interiors opened: no dot, and one line says what was added, with Undo. */
export const CollectionOpened: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: addsTo("Claude Desktop", opens("Interiors")),
  },
};
/** A collection the app made sits in its place in the list with the same dot. */
export const CollectionCreated: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: async ({ app, at }) => {
      at(1);
      await app("Claude Desktop").call("collections.create", { name: "Brutalist type" });
    },
  },
};
/** The line with a long, hostile app name: isolated and shortened, the line never wraps. */
export const CollectionHostileName: Story = {
  args: { connected: [HOSTILE], drive: addsTo(HOSTILE, opens("Interiors")) },
};
/** Round 14, w11: "Show Only These" is clicked: the chip joins the scope chip, the line changes. */
export const CollectionShowOnly: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: addsTo("Claude Desktop", async (d) => {
      await opens("Interiors")(d);
      await clicksOnLine("Show Only These")();
      await until(() => document.querySelector(".sq-shell-search-chip .sq-agent-mark"));
      await until(() =>
        document.querySelector(".sq-shell-view-line")?.textContent?.includes("added these 12"),
      );
    }),
  },
};
/** The chip with a long, hostile app name: cut at 170 px; the line's words isolate it too. */
export const CollectionShowOnlyHostileName: Story = {
  args: {
    connected: [HOSTILE],
    drive: addsTo(HOSTILE, async (d) => {
      await opens("Interiors")(d);
      await clicksOnLine("Show Only These")();
      await until(() => document.querySelector(".sq-shell-search-chip .sq-agent-mark"));
    }),
  },
};
/** Undo on the line under the chip: every save of the session is gone, so "No results". */
export const CollectionShowOnlyEmpty: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: addsTo("Claude Desktop", async (d) => {
      await opens("Interiors")(d);
      await clicksOnLine("Show Only These")();
      await until(() => document.querySelector(".sq-shell-search-chip .sq-agent-mark"));
      await clicksOnLine("Undo")();
      await until(() =>
        [...document.querySelectorAll(".sq-shell-state, [role=status]")].find((e) =>
          e.textContent?.includes("No results"),
        ),
      );
    }),
  },
};
/** Many collections: the list scrolls with a dotted one in view, the bins stay at the foot. */
export const CollectionScrolled: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: async ({ app, own, items, at }) => {
      let last = "";
      for (let n = 1; n <= 24; n++) {
        last = `Moodboard ${n}`;
        await own.call("collections.create", { name: last });
      }
      const { collections } = await own.call("collections.list", {});
      const target = collections.find((c) => c.name === last);
      if (!target) throw new Error("No collection made");
      at(1);
      await app("Claude Desktop").call("collections.addItems", {
        id: target.id,
        itemIds: items.slice(0, 3),
      });
      const dot = await until(() => document.querySelector<HTMLElement>(".sq-shell-rail-dot"));
      dot.closest("a")?.scrollIntoView({ block: "nearest" });
    },
  },
};

/** The button there is with these words, pressed as by a pointer. */
async function press(words: string, within = ""): Promise<void> {
  const button = await until(() =>
    [...document.querySelectorAll<HTMLElement>(`${within} :is(a, button)`)].find((b) =>
      b.textContent?.includes(words),
    ),
  );
  button.click();
}
/** Settings, on its Activity page, and there the line with these words. */
async function opensLine(words: string): Promise<void> {
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: ",", metaKey: true, bubbles: true }),
  );
  await press("Activity", ".sq-settings");
  await until(() => document.querySelector(".sq-activity-page .sq-activity-open"));
  if (!words) return;
  await press(words, ".sq-activity-page");
  await until(
    () => !document.querySelector(".sq-settings") && document.querySelector(".sq-shell-head-facts"),
  );
  // Where the items are is asked beside the page.
  for (let n = 0; n < 30; n++) await frame();
}
/** An app tags so many items, and the line that says so is opened. */
const opensTagged = (count: number, name = "wayfinding", then?: (d: Drive) => Promise<void>) => ({
  connected: ["Claude Desktop"],
  drive: async (d: Drive) => {
    d.at(12);
    const { rows } = await d.own.call("items.query", { limit: count });
    for (let from = 0; from < count; from += 500)
      await d.app("Claude Desktop").call("tags.add", {
        itemIds: rows.slice(from, Math.min(count, from + 500)).map((r) => r[0]),
        name,
      });
    await then?.({ ...d, items: rows.map((r) => r[0]) });
    d.at(0);
    await opensLine(name.slice(0, 20));
  },
});

/** A line of Activity opened: its words over the items it speaks of, and the way back before them. */
export const LineOpened: Story = { args: opensTagged(9) };
export const LineOpenedNarrow: Story = { args: opensTagged(9), tags: ["snap-width-720"] };
export const LineOpenedOne: Story = { args: opensTagged(1) };
/** As many as one act can change. */
export const LineOpenedMany: Story = { args: { ...opensTagged(500), size: 1200 } };
/** Of its items some have been moved to the Trash since, and some are hidden. */
export const LineOpenedSomeAway: Story = {
  args: opensTagged(9, "wayfinding", async ({ own, items }) => {
    await own.call("items.trash", { ids: items.slice(0, 2) });
    await own.call("items.hide", { ids: items.slice(3, 4) });
  }),
};
export const LineOpenedLongName: Story = {
  args: opensTagged(9, `${LONG} and everybody who works on signs in stations and airports`),
};
/** What an app moved to the Trash is shown there. */
export const LineOpenedInTrash: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: async ({ app, items, at }) => {
      at(12);
      await app("Claude Desktop").call("items.trash", { ids: items.slice(0, 4) });
      at(0);
      await opensLine("Trash");
    },
  },
};
/** What an app added is undone here: nothing is left of it. */
export const LineOpenedUndone: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: async ({ app, at }) => {
      at(12);
      await app("Claude Desktop").call("items.add", {
        inputs: [1, 2, 3].map((n) => ({ kind: "note", text: `Header idea ${n}` })),
      });
      at(0);
      await opensLine("Added");
      await press("Undo", ".sq-shell-head");
      await until(() => document.querySelector(".sq-shell-head .sq-activity-tag"));
      for (let n = 0; n < 40; n++) await frame();
    },
  },
};
/** The Activity page, one of its lines with the keys on it. */
export const LineFocused: Story = {
  args: {
    connected: ["Claude Desktop"],
    drive: async ({ app, items, at }) => {
      at(12);
      await app("Claude Desktop").call("tags.add", { itemIds: items.slice(0, 9), name: "signs" });
      await app("Claude Desktop").call("collections.create", { name: "Wayfinding" });
      await app("Claude Desktop").call("items.trash", { ids: items.slice(20, 23) });
      at(0);
      await opensLine("");
      document.querySelectorAll<HTMLElement>(".sq-activity-open")[1]?.focus();
    },
  },
};

/** For the interaction tests: the real clock; tests connect apps with `__agentsMock.app(name)`. */
export const Live: Story = { args: { live: true }, tags: ["no-snap"] };
