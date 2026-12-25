// Settings inside the whole app on the mock core, for the interaction tests: Cmd+, and the host's
// controls, the pairing panel above Settings, and every change going through the real commands.
// Tests drive it through `window.__settingsMock`.
import type { ClientRecord, PairingRequest } from "@squurl/api/types";
import { App, type HostServices, type SettingsControls } from "@squurl/app";
import "@squurl/app/styles.css";
import {
  type CoreClient,
  CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { type MockFile, MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";
import { leavable } from "./leavable.ts";

declare global {
  interface Window {
    __settingsMock?: {
      library: MockLibrary;
      /** What the host's menu would call. */
      controls(): SettingsControls | null;
      /** An agent connects without a token and asks to pair. */
      ask(name: string): void;
      /** The registry as clients.list returns it. */
      list(): Promise<{
        agentAccess: boolean;
        agentsPaused: boolean;
        clients: Pick<ClientRecord, "name" | "scopes" | "state" | "paused">[];
        pending: string[];
      }>;
      /** The next calls of a command fail. */
      fail(command: string, on: boolean): void;
      /** Calls of a command wait (a slow core) until released. */
      hold(command: string): void;
      release(command: string): void;
      /** The core's setup text for an app, as clients.setupText gives it. */
      setupText(app: "claude_desktop" | "claude_code" | "cursor" | "vscode"): Promise<string>;
      /** How many times a command was sent. */
      sent(command: string): number;
      /** The activities history.list holds, newest first: command and whether undone. */
      history(): Promise<{ command: string; client: string; undone: boolean }[]>;
      /** The person renames a collection in the app (an edit made after an agent's change). */
      rename(from: string, to: string): Promise<void>;
      /** Tags the first `count` saves with `name`, as another client would (Tags, R16-2). */
      tag(name: string, count: number): Promise<void>;
      /** Deletes every tag, as another client would: the library starts with none. */
      untagAll(): Promise<void>;
      /** An app describes every picture there is; answers how many have a description. */
      describe(app: string): Promise<number>;
      /** Every tag, by name: its name and the ids of the saves that carry it. */
      tags(): Promise<{ name: string; itemCount: number; saves: string[] }[]>;
      /** Folders come in, by the window itself or the command line, until they are all there. */
      bringIn(who: "window" | "squurl", ...names: string[]): Promise<void>;
      /** Quits and opens again: another window on the same library, with what the host kept. */
      reopen(): void;
      /** The next call of a command is refused as the core refuses it. */
      refuse(command: string, error: { code: string; message: string; details?: object }): void;
    };
  }
}

const DAY = 86_400_000;

/** What lies on the disk: folders of pictures, and an Eagle library of one. */
const FOLDERS: Readonly<Record<string, number>> = {
  Posters: 250,
  Inspiration: 1240,
  Type: 40,
  Maps: 40,
  Lamps: 40,
  "Site Photos": 40,
};
const DISK: readonly MockFile[] = [
  ...Object.entries(FOLDERS).flatMap(([name, n]) =>
    Array.from({ length: n }, (_, i) => ({ path: `${name}/${i}.jpg` })),
  ),
  { path: "Work.library/metadata.json", text: '{ "folders": [] }' },
  { path: "Work.library/images/K.info/metadata.json", text: '{ "name": "chair", "ext": "jpg" }' },
  { path: "Work.library/images/K.info/chair.jpg" },
];

function SettingsInAppStory({
  access = false,
  apps = [],
  activity = false,
  reads = false,
  undid = false,
  twins = false,
  general = false,
}: {
  access?: boolean;
  apps?: string[];
  /** Claude Desktop made a collection and filled it in one session; Cursor tagged items in another. */
  activity?: boolean;
  /**
   * Before them, Zed tagged items and was then revoked and removed; Claude Desktop also searched in
   * its session; after them, Cursor read items in a session of its own.
   */
  reads?: boolean;
  /** Cursor then undid its own tagging, in the same session (board R13-2 A). */
  undid?: boolean;
  /** Claude Code paired twice, ten days apart, under one name (board R13-2 A). */
  twins?: boolean;
  /** Settings opens on General the first time, as in the app; otherwise these stories start on Agents. */
  general?: boolean;
}): ReactElement {
  /** The window that was opened after the first, and which one it is. */
  const [again, setAgain] = useState<{ host: HostServices; nth: number } | null>(null);
  const [env] = useState(() => {
    const library = new MockLibrary({
      items: 24,
      seed: 5,
      agentAccess: true,
      ...(twins ? { startTime: Date.now() - 20 * DAY } : {}),
    });
    for (const name of apps) library.connect({ kind: "agent", name, scopes: ["read"] }).close();
    if (twins) {
      for (const label of ["claude-code", "claude-code-2"]) {
        library.connect({ kind: "agent", name: "Claude Code", label, scopes: ["read"] }).close();
        library.advanceClock(10 * DAY);
      }
    }
    library.service.agentAccess = access;
    const real = createCoreClient(inProcessTransport(library.connect()));
    // Another app on the same library: its changes reach the page only through change events.
    const other = createCoreClient(inProcessTransport(library.connect()));
    if (activity) {
      const agent = (name: string) =>
        createCoreClient(
          inProcessTransport(
            library.connect({ kind: "agent", name, scopes: ["read", "add", "organize", "canvas"] }),
          ),
        );
      void (async () => {
        const ids = (await real.call("items.query", {})).rows.map((r) => r[0]);
        if (reads) {
          await agent("Zed").call("tags.add", { name: "type", itemIds: ids.slice(5, 9) });
          const zed = (await real.call("clients.list", {})).clients.find((c) => c.name === "Zed");
          if (zed) {
            await real.call("clients.revoke", { id: zed.id });
            await real.call("clients.remove", { id: zed.id });
          }
        }
        const claude = agent("Claude Desktop");
        const made = await claude.call("collections.create", { name: "Picks" });
        const h = await real.call("history.list", { limit: 1 });
        const batchId = h.activities[0]?.batchId;
        await claude.call(
          "collections.addItems",
          { id: made.collection.id, itemIds: ids.slice(0, 2) },
          batchId ? { batchId } : {},
        );
        if (reads) await claude.call("items.query", {}, batchId ? { batchId } : {});
        const cursor = agent("Cursor");
        await cursor.call("tags.add", { name: "wayfinding", itemIds: ids.slice(2, 5) });
        if (undid) {
          const tagged = (await real.call("history.list", { limit: 1 })).activities[0];
          if (tagged) {
            await cursor.call(
              "history.undo",
              { target: { kind: "activity", id: tagged.id } },
              { batchId: tagged.batchId },
            );
          }
        }
        if (reads) await cursor.call("items.get", { ids: ids.slice(0, 3) });
      })();
    }
    const failing = new Set<string>();
    const holding = new Map<string, (() => void)[]>();
    const sent = new Map<string, number>();
    const refusing = new Map<string, ConstructorParameters<typeof CoreError>[0]>();
    const client: CoreClient = {
      subscribe: real.subscribe,
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
      call: (async (command: string, ...args: unknown[]) => {
        sent.set(command, (sent.get(command) ?? 0) + 1);
        const waiting = holding.get(command);
        if (waiting) await new Promise<void>((resolve) => waiting.push(resolve));
        if (failing.has(command)) throw new Error("The service did not answer");
        const refusal = refusing.get(command);
        if (refusal) {
          refusing.delete(command);
          throw new CoreError(refusal);
        }
        const result = await (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
          command,
          ...args,
        );
        if (command !== "clients.list") return result;
        // The mock service records no executable; the real one resolves the peer's path.
        const list = result as { pending: PairingRequest[] };
        return {
          ...list,
          pending: list.pending.map((p) => ({ ...p, executablePath: `/usr/local/bin/${p.label}` })),
        };
      }) as CoreClient["call"],
    };
    let controls: SettingsControls | null = null;
    const services: HostServices = {
      mediaUrl: storyMediaUrl,
      connectSettings: (c) => {
        controls = c;
        return () => {
          if (controls === c) controls = null;
        };
      },
    };
    window.__settingsMock = {
      library,
      controls: () => controls,
      ask: (name) => {
        const was = library.service.agentAccess;
        // Agents can ask only while access is on; the tests ask regardless.
        library.service.agentAccess = true;
        library.connect({ kind: "agent", name, state: "pending" });
        library.service.agentAccess = was;
        library.connect({ kind: "agent", name: "Story agent" }).close();
      },
      list: async () => {
        const r = await real.call("clients.list", {});
        return {
          agentAccess: r.agentAccess,
          agentsPaused: r.agentsPaused,
          clients: r.clients
            .filter((c) => c.name !== "Story agent")
            .map(({ name, scopes, state, paused }) => ({ name, scopes, state, paused })),
          pending: r.pending.map((p) => p.name),
        };
      },
      fail: (command, on) => {
        if (on) failing.add(command);
        else failing.delete(command);
      },
      sent: (command) => sent.get(command) ?? 0,
      hold: (command) => {
        if (!holding.has(command)) holding.set(command, []);
      },
      history: async () =>
        (await real.call("history.list", {})).activities.map((a) => ({
          command: a.command,
          client: a.clientName ?? "",
          undone: a.undoneBy !== undefined,
        })),
      rename: async (from, to) => {
        const c = (await real.call("collections.list", {})).collections.find(
          (x) => x.name === from,
        );
        if (c) await real.call("collections.update", { id: c.id, name: to });
      },
      tag: async (name, count) => {
        const ids = (await real.call("items.query", {})).rows.map((r) => r[0]);
        await other.call("tags.add", { name, itemIds: ids.slice(0, count) });
      },
      describe: async (name) => {
        const app = createCoreClient(inProcessTransport(library.connect({ kind: "agent", name })));
        const paired = (await real.call("clients.list", {})).clients.find((c) => c.name === name);
        if (paired) {
          await real.call("clients.update", { id: paired.id, scopes: ["read", "add", "organize"] });
        }
        const { rows } = await real.call("items.query", { filter: { description: "wanted" } });
        await app.call("descriptions.write", {
          descriptions: rows.map((r) => ({ id: r[0], words: "A lamp" })),
        });
        return (await real.call("items.query", { filter: { description: "written" } })).total;
      },
      untagAll: async () => {
        for (const t of (await real.call("tags.list", {})).tags) {
          await other.call("tags.delete", { id: t.id });
        }
      },
      tags: async () => {
        const { tags } = await real.call("tags.list", {});
        return Promise.all(
          tags.map(async (t) => {
            const q = await real.call("items.query", { filter: { tagIds: [t.id] } });
            return { name: t.name, itemCount: t.itemCount, saves: q.rows.map((r) => r[0]).sort() };
          }),
        );
      },
      refuse: (command, error) => {
        refusing.set(command, error as ConstructorParameters<typeof CoreError>[0]);
      },
      bringIn: async (by, ...names) => {
        const who =
          by === "window"
            ? real
            : createCoreClient(
                inProcessTransport(
                  library.connect({ kind: "cli", name: by, scopes: ["read", "add", "organize"] }),
                ),
              );
        // The window follows what comes in once its part for that is there.
        while (!sent.get("moves.list")) await new Promise((r) => setTimeout(r, 20));
        const root = library.give(DISK);
        const paths = names.map((name) => `${root}/${name}`);
        const { id } = (await who.call("moves.look", { paths })).move;
        const reach = async (state: string) => {
          const is = async () =>
            (await who.call("moves.list", {})).moves.find((m) => m.id === id)?.state;
          while ((await is()) !== state) await new Promise((r) => setTimeout(r, 5));
        };
        await reach("ready");
        await who.call("moves.start", { id });
        await reach("ended");
      },
      reopen: () => {
        const host = storyHost(services, false, window.__storyPreferencesKept?.initial);
        sent.clear();
        setAgain((was) => ({ host, nth: (was?.nth ?? 0) + 1 }));
      },
      setupText: async (setup) => (await real.call("clients.setupText", { setup })).text,
      release: (command) => {
        const waiting = holding.get(command) ?? [];
        holding.delete(command);
        for (const resolve of waiting) resolve();
      },
    };
    return { client: leavable(client), host: storyHost(services) };
  });
  return (
    <App
      key={again?.nth}
      client={env.client}
      host={again?.host ?? env.host}
      initial={general ? {} : { settings: "agents" }}
    />
  );
}

export default {
  title: "App/Settings in app",
  component: SettingsInAppStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide", "no-snap"],
} satisfies Meta<typeof SettingsInAppStory>;
type Story = StoryObj<typeof SettingsInAppStory>;

/** As the product starts: agents off, nothing paired. */
export const Fresh: Story = { args: {} };
/** Agents on, with two paired apps at Read. */
export const Paired: Story = { args: { access: true, apps: ["Claude Desktop", "Cursor"] } };
/** Agents on, and two apps that changed things in two sessions (R8-6). */
export const Worked: Story = { args: { access: true, activity: true } };
/** Claude Code paired twice under one name, beside Claude Desktop (board R13-2 A). */
export const Twins: Story = { args: { access: true, apps: ["Claude Desktop"], twins: true } };
/** Worked, and Cursor undid its own tagging (board R13-2 A). */
export const WorkedAndUndid: Story = { args: { access: true, activity: true, undid: true } };
/** Worked, with reads and with the history of an app the person removed. */
export const ReadsAndRemoved: Story = { args: { access: true, activity: true, reads: true } };
/** As the app starts: Settings opens on General the first time, then on the page open last. */
export const FromGeneral: Story = { args: { access: true, general: true } };
