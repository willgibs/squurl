// Color as a search condition (design round 14, R14-1 A): the Color chip, the popover behind it
// (the library's colors, Recent and "Pick a Color on Screen…"), the typed `color:` list, the row
// that offers a color's plain name, and "Closest Color" in the View menu. "Pick a Color on Screen…"
// is the fake host's; nothing here starts the Mac's sampler.
import type { AddInput, RGB24 } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library and its client. */
    __colorMock?: { library: MockLibrary; client: CoreClient };
  }
}

// Two 16 by 16 PNGs made for the mock's tests (conformance scenario 49): stripes and a check.
const STRIPES =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mO4o6EBR7+QAC5xhlENoxqGrwYALeENHxeDRN4AAAAASUVORK5CYII=";
const CHECK =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJElEQVR42mOQszkBRx8uycERLnGGQaiBGEXI4oNRw2g8DAoNAMGTgRCtQlhfAAAAAElFTkSuQmCC";

type Drive = "popover" | "add" | "typed" | "words" | "view";
interface Setup {
  /** No picture read yet: the library has no colors. */
  unread?: boolean;
  /** The Color chip on at the start, the library's heaviest color. */
  chip?: boolean;
  /** Recent colors kept for this library. */
  recent?: boolean;
  /** The Mac host's sampler (the fake host's): the popover's button. */
  sampler?: boolean;
  /** A "Like" chip as well (the first picture): "Most Alike" rules the Order. */
  like?: boolean;
  /** Some items have the tag "Orange", a color's name. */
  orange?: boolean;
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
const find = (selector: string) => until(() => document.querySelector<HTMLElement>(selector));
/** Types into a field as a person would, through React's own setter. */
function type(el: HTMLInputElement, text: string): void {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  set?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

async function run(drive: Drive): Promise<void> {
  await until(settled);
  const field = await until(() =>
    document.querySelector<HTMLInputElement>(".sq-shell-search .sq-search-input"),
  );
  // Folded (the smallest window), the search opens across the toolbar first.
  document.querySelector<HTMLElement>(".sq-shell-search-button")?.click();
  if (drive === "popover") (await find(".sq-search .sq-shell-search-chip-open")).click();
  else if (drive === "add") {
    field.focus();
    field.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    const color = await until(() =>
      [...document.querySelectorAll<HTMLElement>(".sq-shell-suggest-form")].find(
        (b) => b.textContent === "Color",
      ),
    );
    color.click();
  } else if (drive === "typed" || drive === "words") {
    field.focus();
    type(field, drive === "typed" ? "color:F05A28" : "orange");
    await find(".sq-shell-suggest [role='option']");
    // The offer to keep the search comes with its answer, a moment after the last letter.
    await find(".sq-shell-search-keep");
  } else {
    (await find("button[aria-label='View']")).click();
    await find(".sq-shell-view-menu");
  }
  if (drive === "popover" || drive === "add") {
    const pop = await find(".sq-shell-colors");
    await until(() => !pop.querySelector("[data-settling]"));
  }
  await frame();
  await frame();
}

function ColorStory(s: Setup): ReactElement {
  const [env, setEnv] = useState<{
    client: CoreClient;
    host: HostServices;
    initial: InitialState;
  }>();
  const [driving, setDriving] = useState(!!s.drive);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    const library = new MockLibrary({
      items: s.unread ? 0 : 60,
      seed: 3,
      ...(s.unread ? { analysis: "manual" as const } : {}),
    });
    const client = createCoreClient(inProcessTransport(library.connect()));
    void (async () => {
      // Two pictures still being read: the library has no colors yet.
      if (s.unread) {
        const inputs = [STRIPES, CHECK].map(
          (base64) => ({ kind: "data", mime: "image/png", base64 }) as AddInput,
        );
        await client.call("items.add", { inputs });
      }
      const [{ colors }, info] = await Promise.all([
        client.call("library.colors"),
        client.call("library.info"),
      ]);
      if (s.orange) {
        const q = await client.call("items.query", { filter: { kinds: ["image"] }, limit: 5 });
        await client.call("tags.add", { itemIds: q.rows.map((r) => r[0]), name: "Orange" });
      }
      const first = colors[0]?.color;
      const conditions: NonNullable<InitialState["conditions"]> = [];
      if (s.chip && first !== undefined) conditions.push({ type: "color", color: first });
      if (s.like) {
        const q = await client.call("items.query", { filter: { kinds: ["image"] }, limit: 1 });
        const id = q.rows[0]?.[0];
        if (id) conditions.unshift({ type: "like", id });
      }
      const initial: InitialState = conditions.length > 0 ? { conditions } : {};
      const recent: RGB24[] = [
        colors[1]?.color ?? 0x2e3fa8,
        colors[3]?.color ?? 0xd9c7a3,
        0x1fb04a,
      ];
      const kept = s.recent ? { [`search.recentColors:${info.id}`]: JSON.stringify(recent) } : {};
      window.__colorMock = { library, client };
      setEnv({
        client,
        initial,
        host: storyHost({ mediaUrl: storyMediaUrl }, !!s.sampler, kept),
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
  title: "App/Color",
  component: ColorStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof ColorStory>;
type Story = StoryObj<typeof ColorStory>;

/** The library with no condition (for the tests). */
export const Plain: Story = { args: {}, tags: ["no-snap"] };

/** Two pictures not read yet, until a test calls `library.finishAnalysis()`. */
export const Unread: Story = { args: { unread: true }, tags: ["no-snap"] };

/** A "Like" chip and a Color chip (for the tests). */
export const LikeAndColor: Story = { args: { chip: true, like: true }, tags: ["no-snap"] };

/** w7: the Color chip in the capsule; the pictures that hold it, nearest first. */
export const Chip: Story = { args: { chip: true } };

/** w8: the chip's click opens the popover: the library's colors, Recent and the sampler. */
export const Popover: Story = {
  args: { chip: true, recent: true, sampler: true, drive: "popover" },
};

/** No picture read yet and no recent colors: "No colors read yet." under its heading. */
export const NoColorsRead: Story = { args: { unread: true, drive: "add" } };

/** The typed `color:` list: the color's row and "Choose a Color…". */
export const Typed: Story = { args: { drive: "typed" } };

/** A color's plain name: the word finds what has it as a tag, and one row offers the color. */
export const Offered: Story = { args: { orange: true, drive: "words" } };

/** Colors said in plain words, in a library with a tag of such a name (for the tests). */
export const InWords: Story = { args: { orange: true }, tags: ["no-snap"] };

/** The View menu with "Closest Color" first and checked. */
export const ViewMenu: Story = { args: { chip: true, drive: "view" } };

/** The window at its smallest (720 by 500): the popover under the opened folded search. */
export const Smallest: Story = {
  args: { chip: true, recent: true, sampler: true, drive: "popover" },
  tags: ["snap-width-720", "snap-height-500"],
};
