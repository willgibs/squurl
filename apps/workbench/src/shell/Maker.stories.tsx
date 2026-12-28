// Who made it, for several saves at once: the museum pictures, the newest of them by few people.
import { App, type HostServices } from "@squurl/app";
import { samplePicture } from "@squurl/app/sample";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's core and its client. */
    __maker?: { library: MockLibrary; client: CoreClient };
  }
}

interface Setup {
  /** Who made the newest ones, in turn; "" for nobody. */
  makers: readonly string[];
  /** So many are selected, and the dialog is open for them. */
  ask?: number;
}

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const found = get();
    if (found) return found;
    await frame();
  }
}

/** Opens the dialog from the menu of the selected cards. */
async function ask(): Promise<void> {
  const card = await until(() =>
    document.querySelector<HTMLElement>(".sq-grid [role='option'][aria-selected='true']"),
  );
  await until(() => window.__squurlShell?.grid?.controller.record(Number(card.dataset.idx)));
  const r = card.getBoundingClientRect();
  card.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: r.x + 40,
      clientY: r.y + 40,
    }),
  );
  const row = await until(() =>
    [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((el) =>
      el.textContent?.startsWith("Set Maker"),
    ),
  );
  row.click();
  await until(() => document.querySelector("#sq-maker"));
  await until(() => !document.querySelector("[role='menu']"));
}

function MakerStory(p: Setup): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices }>();
  const [driving, setDriving] = useState(p.ask !== undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once per story.
  useEffect(() => {
    const items = [...museum.items]
      .sort((a, b) => a.age - b.age)
      .map((item, i) => {
        const { author: _, ...rest } = item as typeof item & { author?: string };
        const author = p.makers[i];
        return author === undefined ? item : author ? { ...rest, author } : rest;
      });
    const library = new MockLibrary({ library: { ...museum, items }, analysis: "manual" });
    const client = createCoreClient(inProcessTransport(library.connect()));
    window.__maker = { library, client };
    setEnv({
      client,
      host: {
        mediaUrl: (item, use, size) => {
          const file = item.sourceUrl && FILES.get(item.sourceUrl);
          return file ? samplePicture(file, use, size) : undefined;
        },
        preferences: storyPreferences({}),
      },
    });
    if (p.ask !== undefined) void ask().then(() => setDriving(false));
  }, []);
  if (!env) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App
        client={env.client}
        host={env.host}
        initial={{ view: "all", ...(p.ask ? { select: p.ask } : {}) }}
      />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Maker",
  component: MakerStory,
  parameters: { layout: "fullscreen" },
  // Real pictures weigh a great deal, so the window is no larger than the dialog needs.
  tags: ["snap-wide", "snap-width-840", "snap-height-560"],
} satisfies Meta<typeof MakerStory>;
type Story = StoryObj<typeof MakerStory>;

const LENA = "Lena Orsund";
const MAKERS = [LENA, LENA, "Studio Quarterdeck", "", LENA, "Studio Quarterdeck", "", ""];
/** The library itself: what the tests begin with. */
export const Library: Story = { args: { makers: MAKERS }, tags: ["no-snap"] };
/** Several by different people, and some by nobody that is known. */
export const Several: Story = { args: { makers: MAKERS, ask: 8 } };
/** All by one. */
export const Same: Story = { args: { makers: MAKERS, ask: 2 }, tags: ["no-snap"] };
/** A crowd, one with a very long name. */
export const Crowd: Story = {
  args: {
    makers: [
      "Lena Orsund, Tomás Beltrán-Achterberg, Studio Quarterdeck and the students of the Hafenschule für Gestaltung",
      "北斎",
      LENA,
      "",
      LENA,
      "Ada",
      "Bo",
      "Cy",
    ],
    ask: 8,
  },
};
