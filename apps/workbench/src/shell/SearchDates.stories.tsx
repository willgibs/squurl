// Choosing dates and forgetting recent searches (round 13, board 1, A): the picker behind
// "Choose Dates…", the chip it makes, and the recent searches' × and Clear. The clock is pinned
// to 9 March 2026 in New York, en-US, so the pictures do not change with the date.
import { App, type HostPreferences, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Condition, Search } from "@squurl/data";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library, its kept preferences, and a restart of the app. */
    __datesMock?: {
      library: MockLibrary;
      preferences?: HostPreferences;
      key?: string;
      remount?: () => void;
    };
  }
}

const CLOCK = {
  now: () => new Date("2026-03-09T16:00:00.000Z"),
  timeZone: "America/New_York",
  locale: "en-US",
};

interface Start {
  initial: InitialState;
  recent?: Search[];
}
interface Setup {
  prepare: (client: CoreClient) => Promise<Start>;
  /** Steps on the page once it has settled. */
  drive?: (field: HTMLInputElement) => Promise<void>;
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
const find = (selector: string) => until(() => document.querySelector<HTMLElement>(selector));
/** Types into a field as a person would, through React's own setter. */
function type(el: HTMLInputElement, text: string): void {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  set?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
const fields = async () =>
  [...(await find(".sq-shell-dates")).querySelectorAll<HTMLInputElement>("input")] as [
    HTMLInputElement,
    HTMLInputElement,
  ];

/** Focus the words, type `added:` and choose "Choose Dates…". */
async function openPicker(field: HTMLInputElement): Promise<void> {
  field.focus();
  type(field, "added:");
  const rows = await until(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".sq-shell-suggest [role='option']")];
    return all.length > 0 && all;
  });
  rows.at(-1)?.click();
  await fields();
}

async function ids(client: CoreClient) {
  const items = (await client.call("items.query", { limit: 12 })).rows.map((r) => r[0]);
  const tag = async (name: string): Promise<Condition> => {
    const { tag } = await client.call("tags.add", { itemIds: items.slice(0, 6), name });
    return { type: "tag", id: tag.id };
  };
  const { collections } = await client.call("collections.list", {});
  const col = (i: number): Condition => ({
    type: "collection",
    id: (collections[i] ?? collections[0])?.id as never,
  });
  const info = await client.call("library.info", {});
  return { tag, col, libraryId: info.id };
}

function DatesStory({ prepare, drive }: Setup): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices; start: Start }>();
  const [driving, setDriving] = useState(!!drive);
  const [mount, setMount] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    const client = createCoreClient(inProcessTransport(library.connect()));
    window.__datesMock = { library };
    void (async () => {
      const start = await prepare(client);
      const { libraryId } = await ids(client);
      const key = `search.recent:${libraryId}`;
      // Another library's recent searches sit beside this one's: forgetting never touches them.
      const other = {
        "search.recent:lib_other": JSON.stringify([{ words: "kept", conditions: [] }]),
      };
      const kept = storyPreferences(
        start.recent ? { [key]: JSON.stringify(start.recent), ...other } : {},
      );
      window.__datesMock = {
        library,
        preferences: kept,
        key,
        remount: () => setMount((n) => n + 1),
      };
      setEnv({ client, start, host: { mediaUrl: storyMediaUrl, preferences: kept } });
    })();
  }, []);
  useEffect(() => {
    if (!env || !drive) return;
    void (async () => {
      await until(settled);
      const field = await until(() =>
        document.querySelector<HTMLInputElement>("input[aria-label='Search this view']"),
      );
      await drive(field);
      await frame();
      await frame();
      setDriving(false);
    })();
  }, [env, drive]);
  if (!env) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App
        key={mount}
        client={env.client}
        host={env.host}
        initial={env.start.initial}
        search={CLOCK}
      />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Search dates",
  component: DatesStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof DatesStory>;
type Story = StoryObj<typeof DatesStory>;

const withPoster = async (client: CoreClient): Promise<Start> => {
  const { tag } = await ids(client);
  return { initial: { conditions: [await tag("poster")] } };
};
const range = (from?: string, to?: string): Condition => ({
  type: "added",
  ...(from ? { from } : {}),
  ...(to ? { to } : {}),
});

/** w1: "Choose Dates…" opened, nothing typed yet. */
export const PickerEmpty: Story = {
  args: { prepare: withPoster, drive: openPicker },
};

/** w1: Mar 9 to Mar 27, 2026, with To focused. */
export const PickerFilled: Story = {
  args: {
    prepare: withPoster,
    drive: async (field) => {
      await openPicker(field);
      const [from, to] = await fields();
      type(from, "Mar 9, 2026");
      type(to, "Mar 27, 2026");
      to.focus();
    },
  },
};

/** A date that cannot be read: the hint says what to type. */
export const PickerMistake: Story = {
  args: {
    prepare: withPoster,
    drive: async (field) => {
      await openPicker(field);
      const [from] = await fields();
      type(from, "Mar 32");
      from.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    },
  },
};

const chip = (c: Condition) => async (): Promise<Start> => ({ initial: { conditions: [c] } });

/** w3: the chip afterwards, its tooltip shown by keyboard focus. */
export const ChipSameMonth: Story = {
  args: {
    prepare: chip(range("2026-03-09", "2026-03-27")),
    drive: async () => {
      const open = await find(".sq-shell-search-chip-open");
      open.focus();
      await find("[role='tooltip'], .sq-tooltip");
    },
  },
};

/** w3: only From. */
export const ChipSince: Story = { args: { prepare: chip(range("2026-03-09")) } };

/** w3: only To. */
export const ChipUntil: Story = { args: { prepare: chip(range(undefined, "2026-04-17")) } };

/** w4: the recent searches, the highlighted one showing its ×. */
export const RecentForget: Story = {
  args: {
    prepare: async (client) => {
      const { tag, col } = await ids(client);
      return {
        initial: {},
        recent: [
          { words: "grid", conditions: [await tag("poster")] },
          { words: "loop", conditions: [col(1)] },
          { words: "", conditions: [range("2026-03-09", "2026-03-27")] },
          { words: "", conditions: [{ type: "untagged" }] },
        ],
      };
    },
    drive: async (field) => {
      field.focus();
      field.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      await find(".sq-shell-suggest-forget");
    },
  },
};

/** w5: after Clear, the list starts with "Add a condition". */
export const RecentCleared: Story = {
  args: {
    prepare: async () => ({
      initial: {},
      recent: [{ words: "grid", conditions: [range("2026-03-09")] }],
    }),
    drive: async (field) => {
      field.focus();
      field.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      (await find(".sq-shell-suggest-clear")).click();
      await until(() => !document.querySelector(".sq-shell-suggest-clear"));
    },
  },
};

/** The date chip and two more in a 1024 px window. */
export const Narrow: Story = {
  tags: ["snap-width-1024"],
  args: {
    prepare: async (client) => {
      const { tag, col } = await ids(client);
      return {
        initial: {
          search: "grid",
          conditions: [await tag("poster"), col(1), range("2026-03-09", "2026-03-27")],
        },
      };
    },
  },
};

/** The picker in a 1024 px window stays inside it. */
export const NarrowPicker: Story = {
  tags: ["snap-width-1024"],
  args: { prepare: withPoster, drive: openPicker },
};
