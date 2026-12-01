// Settings → Agents on the mock core, one story per state the boards draw (R4-AgentSettings), plus
// long and hostile names. The page is rendered on its own (it fills the window), with the clock
// and time zone pinned so "last used" never drifts. The interaction tests use App/Settings in app.
import type { ClientID, Event } from "@squurl/api/types";
import { Settings } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { ToastProvider } from "@squurl/ui";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

/** Friday 13 November 2026, 21:45 UTC. */
const NOW = Date.UTC(2026, 10, 13, 21, 45);
const MINUTE = 60_000;
const DAY = 86_400_000;

interface App {
  name: string;
  label: string;
  kind?: "agent" | "cli";
  scopes?: ("read" | "add" | "organize")[];
  /** Keep a session open. */
  connected?: boolean;
  /** It ran a command just now. */
  working?: boolean;
  /** Minutes before NOW it was last used. */
  usedAgo?: number;
  revoked?: boolean;
  /** Paused on its own (R8-1). */
  paused?: boolean;
}

interface Setup {
  access?: boolean;
  paused?: boolean;
  apps?: App[];
  /** Names of apps asking to connect. */
  asking?: string[];
}

function SettingsStory({ access = true, paused = false, apps = [], asking = [] }: Setup) {
  const [client] = useState(() => {
    // Requests are made "a moment ago": the mock clock starts just before NOW.
    const lib = new MockLibrary({ items: 0, seed: 9, agentAccess: true, startTime: NOW - MINUTE });
    const working: { id: ClientID; name: string }[] = [];
    for (const a of apps) {
      const c = lib.connect({
        kind: a.kind ?? "agent",
        name: a.name,
        label: a.label,
        scopes: a.scopes ?? ["read"],
      });
      const row = lib.service.records.get(c.client.id);
      if (row && a.usedAgo !== undefined) row.lastSeenAt = NOW - a.usedAgo * MINUTE;
      if (row && a.revoked) row.state = "revoked";
      if (row && a.paused) row.paused = true;
      if (!a.connected) c.close();
      if (a.working) working.push({ id: c.client.id, name: a.name });
    }
    for (const name of asking) lib.connect({ kind: "agent", name, state: "pending" });
    lib.service.agentAccess = access;
    lib.service.agentsPaused = paused;
    const real = createCoreClient(inProcessTransport(lib.connect()));
    // A working app: the activity event it sent a moment ago, replayed to the page's store.
    const c: CoreClient = {
      call: real.call,
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
      subscribe: (fn) => {
        const off = real.subscribe(fn);
        for (const w of working) {
          const event: Event = {
            event: "agent.activity",
            at: new Date(NOW).toISOString(),
            clientId: w.id,
            clientName: w.name,
            command: "items.update",
          };
          queueMicrotask(() => fn(event));
        }
        return off;
      },
    };
    return c;
  });
  return (
    <div style={{ height: "100vh", background: "var(--sq-ground)" }}>
      {/* In the app Settings sits inside the shell's toasts ("Removed <app>"). */}
      <ToastProvider>
        <Settings
          client={client}
          host={{ mediaUrl: () => undefined }}
          initialOpen
          now={NOW}
          timeZone="UTC"
          workingMs={DAY}
        />
      </ToastProvider>
    </div>
  );
}

export default {
  title: "App/Settings",
  component: SettingsStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof SettingsStory>;
type Story = StoryObj<typeof SettingsStory>;

const claude: App = {
  name: "Claude Desktop",
  label: "claude-desktop",
  scopes: ["read", "add", "organize"],
  connected: true,
  working: true,
  usedAgo: 3,
};
const cursor: App = { name: "Cursor", label: "cursor", usedAgo: 3 * 24 * 60 + 60 };
const tool: App = {
  name: "squurl",
  label: "squurl",
  kind: "cli",
  scopes: ["read", "add"],
  connected: true,
  usedAgo: 20,
};

/** R4 state 1: the first visit. Agents are off and nothing is connected. */
export const AccessOff: Story = { args: { access: false } };
/** R4 state 2, without the setup lines (no command backs them): on, no apps yet. UNDRAWN empty panel. */
export const OnNoApps: Story = { args: {} };
/** R4 states 3 and 5 together: one app working, one idle, a command-line tool connected, one revoked and a request waiting. */
export const SeveralApps: Story = {
  args: {
    apps: [
      claude,
      cursor,
      tool,
      { name: "Kestrel", label: "kestrel", revoked: true, usedAgo: 9 * 24 * 60 },
    ],
    asking: ["VS Code"],
  },
};
/** R4 state 6: everything paused; apps stay paired and the switch stays on. */
export const AllPaused: Story = {
  args: { paused: true, apps: [{ ...claude, working: false }, cursor] },
};
/** Names chosen by hostile or careless apps: long, right-to-left overrides, stacked marks, markup. */
export const HostileNames: Story = {
  args: {
    apps: [
      {
        name: `Extremely Long Agent Name ${"That Keeps Going ".repeat(5)}`.trim(),
        label: "long-one",
        connected: true,
        working: true,
        usedAgo: 1,
      },
      { name: "\u202Etxt.exe Squurl Official\u202C", label: "bidi", usedAgo: 30 },
      { name: `Z${"\u0336\u0335\u0334\u0337".repeat(6)}algo agent`, label: "zalgo", usedAgo: 90 },
      {
        name: '<img src=x onerror="window.__pwned=1">\n\tline two',
        label: "markup",
        kind: "cli",
        usedAgo: 2 * 24 * 60,
      },
      { name: "\u200B\u200B\u200B", label: "blank" },
      // Round 8: a long name paused on its own (Resume names it) and a revoked one (Remove names it).
      { name: `Paused ${"Very Long Name ".repeat(6)}`.trim(), label: "paused-long", paused: true },
      { name: `${"R".repeat(100)}\u202Egnp.exe`, label: "revoked-long", revoked: true },
    ],
    asking: [`${"W".repeat(118)}!!`],
  },
};
