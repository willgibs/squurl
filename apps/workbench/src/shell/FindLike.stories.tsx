// A picture dropped on the search, or pasted into it: what looks like it, in the grid, and nothing
// saved. The library is the museum's (apps/workbench/museum) in the mock core, which reads no file:
// a path stands for the picture, and what it is compared by is made from it.
import type { ItemID } from "@squurl/api/types";
import { App, type HostFiles, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: what the next drop or paste carries, and what became of it. */
    __findLike?: {
      client: CoreClient;
      /** What the window sent, in order. */
      sent: string[];
      carried: HostFiles;
      /** How often what was carried was let go of. */
      released: number;
      /** Asking about a picture waits for this. */
      hold: Promise<unknown> | null;
      /** A picture that is saved, by the path it was saved from. */
      saved: { id: ItemID; path: string } | null;
    };
  }
}

interface Setup {
  /** The host has no search for it. */
  without?: boolean;
  drive?: "offered" | "found";
}

const PICTURES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const file = item.sourceUrl === undefined ? undefined : PICTURES.get(item.sourceUrl);
  return file === undefined ? undefined : samplePicture(file, use, size);
};

async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const v = get();
    if (v) return v;
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  }
}

/** Carries a picture over the window, and lets it go on the search. */
async function run(drive: NonNullable<Setup["drive"]>): Promise<void> {
  await until(() => document.querySelector(".sq-grid [role='option']"));
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File(["x"], "a.png", { type: "image/png" }));
  const fire = (type: string, at: { clientX: number; clientY: number }) =>
    document.body.dispatchEvent(
      new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...at }),
    );
  const page = { clientX: 700, clientY: 520 };
  fire("dragenter", page);
  fire("dragover", page);
  const field = await until(() => document.querySelector(".sq-find-field"));
  if (drive === "offered") return;
  const { left, top, width, height } = field.getBoundingClientRect();
  const on = { clientX: left + width / 2, clientY: top + height / 2 };
  fire("dragover", on);
  fire("drop", on);
  await until(() => document.querySelector(".sq-shell-search-chip-thumb img"));
  await until(() =>
    document.querySelector(".sq-shell-view-line")?.textContent?.includes("picture"),
  );
}

function FindLikeStory({ without, drive }: Setup): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices }>();
  const [driving, setDriving] = useState(drive !== undefined);
  useEffect(() => {
    const library = new MockLibrary({ library: museum });
    const core = createCoreClient(inProcessTransport(library.connect()));
    void (async () => {
      const path = "/pictures/Harbor.png";
      // The mock draws no file of its own, so the stories that are photographed go without it.
      const { outcomes } = drive
        ? { outcomes: [] }
        : await core.call("items.add", { inputs: [{ kind: "file", path }] });
      const [saved] = outcomes;
      const sent: string[] = [];
      const client: CoreClient = {
        subscribe: core.subscribe,
        ...(core.onReconnect ? { onReconnect: core.onReconnect.bind(core) } : {}),
        call: (async (command: string, ...rest: unknown[]) => {
          sent.push(command);
          if (command === "items.likePicture") await window.__findLike?.hold;
          return (core.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...rest);
        }) as CoreClient["call"],
      };
      const given = async (): Promise<HostFiles> => ({
        ...(window.__findLike?.carried ?? { paths: [] }),
        done: () => {
          if (window.__findLike) window.__findLike.released++;
        },
      });
      window.__findLike = {
        client: core,
        sent,
        carried: { paths: ["/tmp/given/Kettle.png"] },
        released: 0,
        hold: null,
        saved: saved?.status === "added" ? { id: saved.id, path } : null,
      };
      setEnv({
        client,
        host: {
          mediaUrl,
          preferences: storyPreferences({}),
          ...(without ? {} : { findsLike: true }),
          intake: { drop: given, paste: given, choose: async () => ({ paths: [] }) },
        },
      });
    })();
  }, [without, drive]);
  useEffect(() => {
    if (env && drive) void run(drive).then(() => setDriving(false));
  }, [env, drive]);
  if (!env) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} />
      {driving ? <span data-settling="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Find Its Like",
  component: FindLikeStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof FindLikeStory>;
type Story = StoryObj<typeof FindLikeStory>;

export const Playground: Story = { args: {} };

/** A window whose host has no search for a picture: a drop saves wherever it lands. */
export const Without: Story = { args: { without: true } };

/** A picture is over the window. */
export const Offered: Story = { args: { drive: "offered" }, tags: ["!no-snap", "snap-wide"] };

/** Let go on the search. */
export const Found: Story = { args: { drive: "found" }, tags: ["!no-snap", "snap-wide"] };
