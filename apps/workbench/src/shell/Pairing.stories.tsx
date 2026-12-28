// Pairing end to end on the mock core: an agent connects unpaired and asks to pair, the mock
// service lists the request, and the app shows the panel and answers through
// clients.answerPairing. The interaction tests drive it through `window.__pairingMock`.
import type { AgentAppSetup, ClientRecord, PairingRequest } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import {
  type CoreClient,
  CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { drawnIcon } from "./drawnIcons.ts";
import { storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    __pairingMock?: {
      library: MockLibrary;
      /** An agent connects without a token and asks to pair. */
      ask(name: string): void;
      /** The service's pending list, as clients.list returns it. */
      pending(): Promise<PairingRequest[]>;
      /** Registered clients and declined labels, as clients.list returns them. */
      registry(): Promise<{ clients: ClientRecord[]; declined: string[] }>;
      /** Answers fail until set back to false. */
      failAnswers(fail: boolean): void;
      /** The service drops a request (its 120 s ran out, or it was answered elsewhere). */
      drop(name: string): void;
      /** How many times the app has called a command. */
      calls(command: string): number;
    };
  }
}

const plainHost: HostServices = { mediaUrl: storyMediaUrl };
const iconHost: HostServices = { ...plainHost, appIcon: drawnIcon };

/** Where the sample requests' programs live, as the service would resolve them. */
function pathFor(name: string): string {
  const known: Record<string, string> = {
    "Claude Desktop": "/Applications/Claude.app/Contents/MacOS/Claude",
    Cursor: "/Applications/Cursor.app/Contents/MacOS/Cursor",
  };
  return known[name] ?? `/usr/local/bin/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

function PairingStory({
  ask = [],
  refuseList = false,
  startedBy,
}: {
  ask?: string[];
  /** The core has no app-level service (the Mac app today): clients.list is refused. */
  refuseList?: boolean;
  /** What started those that ask, as macOS would say; the host then has icons. */
  startedBy?: AgentAppSetup;
}): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 24, seed: 5, agentAccess: true }); // agents may ask
    const real = createCoreClient(inProcessTransport(library.connect()));
    let fail = false;
    const counts = new Map<string, number>();
    const client: CoreClient = {
      subscribe: real.subscribe,
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
      call: ((command: string, ...args: unknown[]) => {
        counts.set(command, (counts.get(command) ?? 0) + 1);
        if (refuseList && command === "clients.list") {
          return Promise.reject(
            new CoreError({ code: "UNKNOWN_COMMAND", message: "unknown command clients.list" }),
          );
        }
        if (fail && command === "clients.answerPairing") {
          return Promise.reject(new Error("The pairing service did not answer"));
        }
        const result = (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
          command,
          ...args,
        );
        if (command !== "clients.list") return result;
        // The mock service records no executable; the real one resolves the peer's path.
        return result.then((r) => {
          const list = r as { pending: PairingRequest[] };
          return {
            ...list,
            pending: list.pending.map((p) => ({ ...p, executablePath: pathFor(p.name) })),
          };
        });
      }) as CoreClient["call"],
    };
    const request = (name: string) => {
      const app = startedBy ? { app: startedBy } : {};
      library.connect({ kind: "agent", name, state: "pending", ...app });
      // Nothing announces a request; a paired agent connecting sends client.presence, which
      // the app takes as a hint to read the list again.
      library.connect({ kind: "agent", name: "Story agent" }).close();
    };
    for (const name of ask) request(name);
    window.__pairingMock = {
      library,
      ask: request,
      pending: async () => (await real.call("clients.list", {})).pending,
      registry: async () => {
        const list = await real.call("clients.list", {});
        return { clients: list.clients, declined: list.declined };
      },
      failAnswers: (f) => {
        fail = f;
      },
      drop: (name) => {
        const at = library.service.pending.findIndex((r) => r.name === name);
        if (at >= 0) library.service.pending.splice(at, 1);
      },
      calls: (command) => counts.get(command) ?? 0,
    };
    return { client };
  });
  return <App client={env.client} host={startedBy ? iconHost : plainHost} />;
}

export default {
  title: "App/Pairing",
  component: PairingStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide", "no-snap"],
} satisfies Meta<typeof PairingStory>;
type Story = StoryObj<typeof PairingStory>;

/** Claude Desktop asks to connect while the library is open. */
export const Request: Story = { args: { ask: ["Claude Desktop"] } };
/** What macOS says started it decides whose icon it wears (a drawn one), not what it calls itself. */
export const OwnIcon: Story = {
  args: { ask: ["Claude Desktop"], startedBy: "claude_desktop" },
};
/** Two apps ask at once: the second waits its turn. */
export const TwoRequests: Story = { args: { ask: ["Claude Desktop", "Cursor"] } };
/** Nothing pending yet; tests ask through `window.__pairingMock`. */
export const Idle: Story = { args: {} };
/** The Mac app today: a core with no service layer refuses clients.list. Nothing shows. */
export const ServiceMissing: Story = { args: { refuseList: true } };
