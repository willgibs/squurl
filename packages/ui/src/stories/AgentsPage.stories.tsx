import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useRef, useState } from "react";
import { type AgentAppView, AgentsPage, type AgentsPageProps } from "../components/AgentsPage.tsx";
import { SettingsSurface } from "../components/Settings.tsx";
import { createToastManager, ToastProvider } from "../components/Toast.tsx";

// The Agents page's own states that the mock cannot hold still: changes sent and not yet confirmed
// by the core, a refusal that stays until dismissed, a waiting request with its one action (it
// brings up the pairing panel), and round 8's rows with a menu or a confirmation held open.

/** Friday 13 November 2026, 21:45 UTC. */
const NOW = Date.UTC(2026, 10, 13, 21, 45);
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const apps: AgentAppView[] = [
  {
    id: "c1",
    name: "Claude Desktop",
    kind: "agent",
    level: "read",
    state: "active",
    presence: "connected",
    lastUsedAt: ago(3),
    change: { kind: "level", level: "organize" },
  },
  {
    id: "c2",
    name: "Cursor",
    kind: "agent",
    level: "add",
    state: "active",
    presence: "idle",
    lastUsedAt: ago(90),
    change: { kind: "revoke" },
  },
  {
    id: "c3",
    name: "squurl",
    kind: "cli",
    level: "read",
    state: "active",
    presence: "idle",
    lastUsedAt: ago(20),
  },
];

const noop = () => {};

function Page(props: Partial<AgentsPageProps>): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <div style={{ height: "100vh", background: "var(--sq-ground)" }}>
      <SettingsSurface open onClose={noop} initialFocus={heading}>
        <AgentsPage
          status="ready"
          agentAccess
          agentsPaused={false}
          apps={apps}
          revoked={[]}
          requests={[{ id: "r1", name: "VS Code", kind: "agent", requestedAt: ago(0) }]}
          onAccessChange={noop}
          onResumeAll={noop}
          onLevelChange={noop}
          onRevoke={noop}
          onReview={noop}
          headingRef={heading}
          now={NOW}
          timeZone="UTC"
          {...props}
        />
      </SettingsSurface>
    </div>
  );
}

export default {
  title: "Settings/Agents page states",
  component: Page,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof Page>;
type Story = StoryObj<typeof Page>;

/** Agents being turned off, a level being raised, an app being revoked: each still pending. */
export const Pending: Story = { args: { changing: { agentAccess: false } } };

/** The core refused a change: the old state stays, with an error until dismissed. */
export const Refused: Story = {
  args: {
    apps: apps.map(({ change: _, ...a }) => a),
    notices: [{ id: "1", text: "Could not revoke Cursor. The service did not answer" }],
  },
};

/** Agents off and being turned on. */
export const TurningOn: Story = {
  args: { agentAccess: false, apps: [], requests: [], changing: { agentAccess: true } },
};

/** Round 8's three paired apps (boards R8-1): Cursor paused on its own. */
const round8: AgentAppView[] = [
  {
    id: "c1",
    name: "Claude Desktop",
    kind: "agent",
    level: "organize",
    state: "active",
    presence: "working",
    lastUsedAt: ago(3),
  },
  {
    id: "c2",
    name: "Cursor",
    kind: "agent",
    level: "read",
    state: "active",
    presence: "idle",
    paused: true,
    lastUsedAt: ago(3 * 24 * 60 + 60),
  },
  {
    id: "c3",
    name: "squurl",
    kind: "cli",
    level: "add",
    state: "active",
    presence: "connected",
    lastUsedAt: ago(20),
  },
];

/** R8-1 B: an app paused on its own; Resume takes its access control's place. */
export const PausedApp: Story = { args: { apps: round8, requests: [] } };

/** R8-1 B: the row's menu, open on squurl: "Pause squurl", then "Revoke squurl". */
export const RowMenu: Story = {
  args: { apps: round8, requests: [], initialOpen: { menu: "c3" } },
};

/** Set to Organize before that level included boards: the row says so, and its menu allows them. */
export const WithoutBoards: Story = {
  args: {
    apps: round8.map((a) => (a.id === "c1" ? { ...a, withoutBoards: true } : a)),
    requests: [],
    initialOpen: { menu: "c1" },
  },
};

/** R8-1 B with "All agents are paused": Resume all lifts only the global pause. */
export const PausedUnderPauseAll: Story = {
  args: {
    agentsPaused: true,
    apps: round8.map((a) => (a.id === "c1" ? { ...a, presence: "idle" } : a)),
    requests: [],
  },
};

/** Round 8's stand-ins for revoked apps (boards R8-2). */
const revoked: AgentAppView[] = [
  { id: "k", name: "Kestrel", kind: "agent", level: "read", state: "revoked", presence: "idle" },
  { id: "j", name: "Juniper", kind: "agent", level: "add", state: "revoked", presence: "idle" },
];
const paired = round8.map(({ paused: _, ...a }) => a);

/** R8-2 A: each revoked app has a neutral Remove. */
export const RevokedList: Story = { args: { apps: paired, revoked, requests: [] } };

/** R8-2 A: Remove asks first; Cancel is the default button. */
export const RemoveConfirmation: Story = {
  args: { apps: paired, revoked, requests: [], initialOpen: { remove: "k" } },
};

/** R8-2 A afterwards: the row has gone and a toast says so (Settings adds it once the core agrees). */
export const Removed: Story = {
  args: { apps: paired, revoked: revoked.slice(1), requests: [] },
  render: (args) => <WithToast title="Removed Kestrel" {...args} />,
};

function WithToast({ title, ...args }: Partial<AgentsPageProps> & { title: string }): ReactElement {
  const [toasts] = useState(() => {
    const m = createToastManager();
    queueMicrotask(() => m.add({ title }));
    return m;
  });
  return (
    <ToastProvider toastManager={toasts} timeout={0}>
      <Page {...args} />
    </ToastProvider>
  );
}

/** R8-5 A: the core cannot read its list of paired apps. One panel; the switch off and disabled. */
export const UnreadableList: Story = {
  args: { agentAccess: false, registryUnavailable: true, apps: [], requests: [] },
};

/** R8-5 A: Reset asks first; Cancel is the default button. */
export const ResetConfirmation: Story = {
  args: {
    agentAccess: false,
    registryUnavailable: true,
    apps: [],
    requests: [],
    initialOpen: { reset: true },
  },
};

const LONG = `Extremely Long Agent Name ${"That Keeps Going ".repeat(5)}`.trim();
const hostile: AgentAppView[] = [
  { ...paired[0], id: "h1", name: LONG } as AgentAppView,
  {
    ...paired[1],
    id: "h2",
    name: "\u202Etxt.exe Squurl Official\u202C",
    paused: true,
  } as AgentAppView,
];
const hostileRevoked: AgentAppView[] = [
  { ...revoked[0], id: "h3", name: `${"W".repeat(118)}!!` } as AgentAppView,
  { ...revoked[1], id: "h4", name: '<img src=x onerror="window.__pwned=1">' } as AgentAppView,
];

/** Hostile and long names in round 8's places: a paused row, the row menu, revoked rows. */
export const HostileNamesMenu: Story = {
  args: { apps: hostile, revoked: hostileRevoked, requests: [], initialOpen: { menu: "h1" } },
};

/** A long name without spaces in the Remove confirmation's title and text. */
export const HostileRemoveConfirmation: Story = {
  args: { apps: hostile, revoked: hostileRevoked, requests: [], initialOpen: { remove: "h3" } },
};
