// More like this (design round 14, R14-1 A): the pictures nearest to one as a search with a
// "Like" chip, its end line, "Most Alike" in the View menu, and the Inspector's Similar section.
import type { AddInput, ItemID } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library, its client and the picture the chip stands for. */
    __likeMock?: { library: MockLibrary; client: CoreClient; source: ItemID };
  }
}

// Two 16 by 16 PNGs made for the mock's tests (conformance scenario 49): stripes and a check.
const STRIPES =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mO4o6EBR7+QAC5xhlENoxqGrwYALeENHxeDRN4AAAAASUVORK5CYII=";
const CHECK =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJElEQVR42mOQszkBRx8uycERLnGGQaiBGEXI4oNRw2g8DAoNAMGTgRCtQlhfAAAAAElFTkSuQmCC";

type Drive = "end" | "far" | "view" | "inspector";
interface Setup {
  items?: number;
  /** Pictures still being read: added after the start, with analysis by hand. */
  pending?: boolean;
  /** The chip's own picture is still being read: the core answers pending with no rows yet. */
  unread?: boolean;
  /** Narrows the search to a tag only the source has: no rows. */
  alone?: boolean;
  title?: string;
  drive?: Drive;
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
const grid = () => document.querySelector<HTMLElement>(".sq-shell-grid");
const endLine = () => document.querySelector<HTMLElement>(".sq-shell-like-end");

async function toEnd(): Promise<void> {
  const line = await until(endLine);
  const g = await until(grid);
  g.scrollTop = g.scrollHeight;
  await frame();
  await frame();
  line.scrollIntoView({ block: "end" });
  await frame();
}

async function run(drive: Drive): Promise<void> {
  await until(settled);
  if (drive === "end") await toEnd();
  else if (drive === "far") {
    for (let i = 0; i < 3; i++) {
      const more = await until(() => endLine()?.querySelector<HTMLButtonElement>("button"));
      more.click();
      await until(() => !endLine()?.textContent?.includes(`${50 * (i + 1)} pictures`));
    }
    await until(() => endLine()?.textContent?.includes("as far as it goes"));
    await toEnd();
  } else if (drive === "view") {
    (await until(() => document.querySelector<HTMLElement>("button[aria-label='View']"))).click();
    await until(() => document.querySelector(".sq-shell-view-menu"));
  } else {
    const card = await until(() =>
      document.querySelector<HTMLElement>(".sq-grid [role='option'][data-idx='0']"),
    );
    await until(() => window.__squurlShell?.grid?.controller.record(0));
    card.focus();
    card.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    const panel = await until(() => document.querySelector(".sq-shell-inspector"));
    await until(() => panel.querySelector(".sq-shell-similar"));
  }
  await frame();
  await frame();
}

function LikeStory(s: Setup): ReactElement {
  const [env, setEnv] = useState<{
    client: CoreClient;
    host: HostServices;
    initial: InitialState;
  }>();
  const [driving, setDriving] = useState(!!s.drive);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    const library = new MockLibrary({
      items: s.items ?? 60,
      seed: 3,
      ...(s.pending || s.unread ? { analysis: "manual" as const } : {}),
    });
    const client = createCoreClient(inProcessTransport(library.connect()));
    void (async () => {
      const first = await client.call("items.query", {
        filter: { kinds: ["image"] },
        sort: "newest",
        limit: 1,
      });
      let source = first.rows[0]?.[0] as ItemID;
      if (s.pending) {
        library.finishAnalysis();
        const inputs = [STRIPES, CHECK].map(
          (base64) => ({ kind: "data", mime: "image/png", base64 }) as AddInput,
        );
        await client.call("items.add", { inputs });
      }
      if (s.unread) {
        library.finishAnalysis();
        const input = { kind: "data", mime: "image/png", base64: STRIPES } as AddInput;
        const { outcomes } = await client.call("items.add", { inputs: [input] });
        const added = outcomes[0];
        if (added?.status === "added") source = added.id;
      }
      if (s.title !== undefined) await client.call("items.update", { id: source, title: s.title });
      const conditions: NonNullable<InitialState["conditions"]> = [{ type: "like", id: source }];
      if (s.alone) {
        const { tag } = await client.call("tags.add", { itemIds: [source], name: "only-one" });
        conditions.push({ type: "tag", id: tag.id });
      }
      window.__likeMock = { library, client, source };
      setEnv({
        client,
        initial: { conditions },
        host: { mediaUrl: storyMediaUrl, preferences: storyPreferences({}) },
      });
    })();
  }, []);
  useEffect(() => {
    if (!env || !s.drive) return;
    void run(s.drive).then(() => setDriving(false));
  }, [env, s.drive]);
  if (!env) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={env.initial} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/More Like This",
  component: LikeStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof LikeStory>;
type Story = StoryObj<typeof LikeStory>;

/** w3: the "Like" chip and the nearest pictures, most alike first. */
export const LikeChip: Story = { args: {} };

/** w4: the end of the 50 nearest, with "Show 50 More". */
export const EndLine: Story = { args: { items: 160, drive: "end" } };

/** At 200: "That is as far as it goes." and no button. */
export const AsFarAsItGoes: Story = { args: { items: 360, drive: "far" } };

/** Pictures still being read: the pending line. */
export const Pending: Story = { args: { items: 20, pending: true, drive: "end" } };

/** The chip's own picture not yet read: the pending line alone, no "No results". */
export const PendingNoRows: Story = { args: { unread: true } };

/** Nothing alike passes the other chips: the built "No results". */
export const NoResults: Story = { args: { alone: true } };

/** w5: the View menu with "Most Alike" first and checked. */
export const ViewMenu: Story = { args: { drive: "view" } };

/** w2: the Inspector's Similar section, the four nearest and "More Like This". */
export const InspectorSimilar: Story = { args: { drive: "inspector" } };

/** A title of 500 characters: the chip stops at its width with an ellipsis. */
export const LongTitle: Story = { args: { title: `Harbor Festival poster ${"a".repeat(477)}` } };

/** The window at its smallest (720 by 500 since NW1): the chip in the built folded search. */
export const Smallest: Story = {
  args: {},
  tags: ["snap-width-720", "snap-height-500"],
};
