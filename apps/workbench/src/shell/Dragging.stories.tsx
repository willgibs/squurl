// Dragging saves onto the rail (board R11-5, A and A). Each story holds the drag at its moment:
// one card in the air (w1), twelve as a stack (w2), over a collection (w4) and over the Trash (w8)
// with the words by the pointer, and after the drop with the toast (w6). The drag is driven with
// the pointer events the grid listens to, so everything on screen is the real shell's.
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hooks: the story's core and the name of every command the page sent. */
    __dragMock?: { library: MockLibrary; client: CoreClient; calls: string[] };
    /** A test's stand-in for the Mac app's drag out, set before the story loads. */
    __dragOutHost?: HostServices["dragOut"];
  }
}

interface Setup {
  initial?: InitialState;
  /** Steps on the core before the app mounts. */
  prepare?: (client: CoreClient) => Promise<void>;
  /** Steps on the page once it has settled; the screenshot waits for them. */
  drive?: () => Promise<void>;
  /** The Mac shell's `shell.takeDrop` stand-in: no file arrived, this many promised never came. */
  missing?: number;
}

type Point = { x: number; y: number };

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

/** A mouse pointer event on the pressed card: the grid follows the gesture from there. */
function fire(card: HTMLElement, type: string, at: Point, held = true): void {
  card.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: at.x,
      clientY: at.y,
      button: 0,
      buttons: held ? 1 : 0,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
    }),
  );
}

const cardAt = (idx: number) =>
  until(() => document.querySelector<HTMLElement>(`.sq-shell-grid [data-idx="${idx}"]`));

/** A point on a rail row, `fx` of the way across it. */
const onRow = async (name: string, fx = 0.5): Promise<Point> => {
  const row = await until(() =>
    [...document.querySelectorAll<HTMLElement>(".sq-shell-rail .sq-rail-row")].find(
      (a) => a.textContent === name,
    ),
  );
  const r = row.getBoundingClientRect();
  return { x: r.left + r.width * fx, y: r.top + r.height / 2 };
};

/** Presses the second card a little left of and above its middle and carries it to `to`. */
async function carry(to: Point | Promise<Point>, drop = false): Promise<void> {
  const card = await cardAt(1);
  const r = card.getBoundingClientRect();
  const from = { x: r.left + r.width * 0.45, y: r.top + r.height * 0.4 };
  const end = await to;
  fire(card, "pointerdown", from);
  for (let i = 1; i <= 8; i++) {
    fire(card, "pointermove", {
      x: from.x + ((end.x - from.x) * i) / 8,
      y: from.y + ((end.y - from.y) * i) / 8,
    });
    await frame();
  }
  if (!drop) return;
  fire(card, "pointerup", end, false);
  await until(() => document.querySelector(".sq-toast"));
}

/**
 * A picture dropped from a browser as a file promise, as the page sees it: the drop names an
 * address and carries no file of its own; the host's answer says what arrived.
 */
async function dropPromise(): Promise<void> {
  const area = await until(() => document.querySelector(".sq-shell-grid-area"));
  const dt = new DataTransfer();
  dt.setData("text/uri-list", "https://example.com/picture.jpg");
  const r = area.getBoundingClientRect();
  const at = { clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.5 };
  for (const type of ["dragenter", "dragover", "drop"]) {
    area.dispatchEvent(
      new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, ...at }),
    );
  }
  await until(() => document.querySelector(".sq-toast"));
}

function DragStory({ initial, prepare, drive, missing }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    const real = createCoreClient(inProcessTransport(library.connect()));
    const calls: string[] = [];
    const client: CoreClient = {
      call: ((command: string, ...args: unknown[]) => {
        calls.push(command);
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
      subscribe: (h) => real.subscribe(h),
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    };
    window.__dragMock = { library, client: real, calls };
    const host: HostServices = {
      mediaUrl: storyMediaUrl,
      preferences: storyPreferences(),
      ...(window.__dragOutHost ? { dragOut: window.__dragOutHost } : {}),
      ...(missing === undefined
        ? {}
        : {
            intake: {
              drop: async () => ({ paths: [], missing }),
              paste: async () => ({ paths: [] }),
              choose: async () => ({ paths: [] }),
            },
          }),
    };
    return { real, client, host, calls };
  });
  const [ready, setReady] = useState(!prepare);
  const [driving, setDriving] = useState(!!drive);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (!prepare) return;
    void (async () => {
      await prepare(env.real);
      env.calls.length = 0;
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
      <App client={env.client} host={env.host} initial={{ view: "all", ...initial }} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Dragging",
  component: DragStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof DragStory>;
type Story = StoryObj<typeof DragStory>;

/** w1: one card in the air, its own picture at 150 px with the drag shadow; its place fades. */
export const OneCard: Story = { args: { drive: () => carry({ x: 640, y: 300 }) } };

/** w2: twelve selected travel as a fanned stack of three with the count; the twelve fade. */
export const Twelve: Story = {
  args: { initial: { select: 12 }, drive: () => carry({ x: 640, y: 300 }) },
};

/** w4: over a collection, the row takes the current fill and an ink edge; the words say it. */
export const OverCollection: Story = {
  args: { initial: { select: 12 }, drive: () => carry(onRow("Interiors", 0.55)) },
};

/** w8: over the Trash at the rail's foot. */
export const OverTrash: Story = {
  args: { initial: { select: 3 }, drive: () => carry(onRow("Trash", 0.45)) },
};

/** w6: after the drop, the toast with Undo; the selection stays. */
export const AfterDrop: Story = {
  args: { initial: { select: 12 }, drive: () => carry(onRow("Interiors", 0.55), true) },
};

/**
 * FX1's point C: a picture dropped from a browser whose promised file never arrived. The built
 * failure toast says it in the add's own words: "Could not add 1 file: the file could not be read".
 */
export const PromisedFileMissing: Story = { args: { missing: 1, drive: dropPromise } };

/** For the interaction tests: the library at rest. */
export const Playground: Story = { args: {}, tags: ["no-snap"] };

/** For the interaction tests: more collections than the rail's list shows at once. */
export const ManyCollections: Story = {
  args: {
    prepare: async (client) => {
      for (let i = 1; i <= 30; i++) {
        await client.call("collections.create", { name: `Study ${String(i).padStart(2, "0")}` });
      }
    },
  },
  tags: ["no-snap"],
};
