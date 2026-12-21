// Round 15, R15-1: the rail hidden by hand. Shown, its toggle sits at the right of the rail's
// top row; hidden, a 40 px glass toggle sits after the window buttons' place (empty here: a
// browser has no window buttons), the grid starts at 16 and the toolbar at 136. A stand-in for
// the Mac host's menu bar records what the page tells it and can choose an item.
import type { TransientPlace } from "@squurl/api/types";
import { App, type HostFiles, type HostServices, type SettingsControls } from "@squurl/app";
import "@squurl/app/styles.css";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

type MenuItemState = Parameters<NonNullable<HostServices["setMenuItems"]>>[0][number];

declare global {
  interface Window {
    /** Test hooks: what the page told the menu bar and the window buttons, and a chosen item. */
    __menuMock?: {
      items: MenuItemState[][];
      /** Each description's `editing`: a text field had focus. */
      editing: boolean[];
      buttons: (number | null)[];
      choose(command: string): void;
      /** Squurl › About Squurl: Settings' About page. */
      about(): void;
      /** The open panel (`picker` only): how often it was asked for, and its answer. */
      picks: number;
      settlePick(fail?: boolean): void;
    };
  }
}

interface Setup {
  /** The stored `rail.hidden`, as JSON text; none: nothing stored. */
  stored?: string;
  items?: number;
  /** Where the app runs from: a temporary place shows the rail at the start (decision 7a). */
  place?: TransientPlace | null;
  /** "loading" never answers queries. */
  core?: "ok" | "loading";
  /** The Mac's open panel as the intake's `choose`, pending until the test settles it. */
  picker?: boolean;
}

function RailHiddenStory({
  stored = "true",
  items = 60,
  place = null,
  core = "ok",
  picker = false,
}: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items, seed: 3, agentAccess: true });
    library.service.appInfo = {
      version: "1.0.0",
      build: "214",
      ...(place ? { transientPlace: place } : {}),
    };
    let client = createCoreClient(inProcessTransport(library.connect()));
    if (core === "loading") {
      const real = client;
      client = {
        ...real,
        call: ((command: string, ...args: unknown[]) =>
          command === "items.query"
            ? new Promise(() => {})
            : (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
                command,
                ...args,
              )) as typeof real.call,
      };
    }
    const listeners = new Set<(command: string) => void>();
    let settings: SettingsControls | null = null;
    const pending: { resolve(f: HostFiles): void; reject(e: Error): void }[] = [];
    const mock: NonNullable<Window["__menuMock"]> = {
      items: [],
      editing: [],
      buttons: [],
      choose: (command) => {
        for (const l of listeners) l(command);
      },
      about: () => settings?.open("about"),
      picks: 0,
      settlePick: (fail = false) => {
        for (const p of pending.splice(0)) {
          if (fail) p.reject(new Error("the panel failed"));
          else p.resolve({ paths: [] });
        }
      },
    };
    window.__menuMock = mock;
    const host: HostServices = {
      ...storyHost(
        { mediaUrl: storyMediaUrl },
        false,
        stored === "" ? {} : { "rail.hidden": stored },
      ),
      onMenuCommand: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      setMenuItems: (list, editing = false) => {
        mock.items.push(list.map((i) => ({ ...i })));
        mock.editing.push(editing);
      },
      setWindowButtons: (centerY) => void mock.buttons.push(centerY),
      connectSettings: (controls) => {
        settings = controls;
        return () => {
          if (settings === controls) settings = null;
        };
      },
      ...(picker
        ? {
            intake: {
              drop: async () => ({ paths: [] }),
              paste: async () => ({ paths: [] }),
              choose: () => {
                mock.picks += 1;
                return new Promise<HostFiles>((resolve, reject) =>
                  pending.push({ resolve, reject }),
                );
              },
            },
          }
        : {}),
    };
    return { client, host };
  });
  const app = <App client={env.client} host={env.host} />;
  return core === "loading" ? (
    <div data-never-settles="" style={{ display: "contents" }}>
      {app}
    </div>
  ) : (
    app
  );
}

export default {
  title: "App/Rail hidden",
  component: RailHiddenStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof RailHiddenStory>;
type Story = StoryObj<typeof RailHiddenStory>;

/** Hidden at 1280: the search unfolded, the toggle after the window buttons' place. */
export const Hidden: Story = { args: {} };

/** Shown at 720 with the Mac's open panel as the intake (FX3: Add opens one picker). */
export const ShownPicker: Story = { args: { stored: "", picker: true }, tags: ["no-snap"] };

/** Hidden at 720 by 500, the window at its smallest: three columns, the search folded. */
export const Hidden720: Story = { args: {}, tags: ["snap-width-720", "snap-height-500"] };

/** Shown at 720, with the toggle at the right of the rail's top row. */
export const Shown720: Story = { args: { stored: "" }, tags: ["snap-width-720"] };

/** An empty library with the rail hidden: the empty state, centered in the wider grid area. */
export const HiddenEmpty: Story = { args: { items: 0 } };

/** The library loading with the rail hidden (the toggle works meanwhile). */
export const HiddenLoading: Story = { args: { core: "loading" }, tags: ["no-snap"] };

/** Running from a temporary place with `rail.hidden` stored: the rail shows (decision 7a). */
export const HiddenStoredTemporaryPlace: Story = {
  args: { place: "translocated" },
  tags: ["no-snap"],
};
