import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useRef } from "react";
import {
  ActivityPage,
  type ActivitySessionView,
  RecentActivity,
} from "../components/ActivityFeed.tsx";
import { type AgentAppView, AgentsPage } from "../components/AgentsPage.tsx";
import { SettingsSurface } from "../components/Settings.tsx";

// What agents did (board R8-6), in states the mock cannot hold still: an undo on its way, a
// refused undo (UNDRAWN: the page's own notice), a long and hostile summary, and the Activity page
// filtered by app. The clock and time zone are pinned.

/** Friday 13 November 2026, 21:45 UTC. */
const NOW = Date.UTC(2026, 10, 13, 21, 45);
const at = (day: number, h: number, m: number) =>
  new Date(Date.UTC(2026, 10, day, h, m)).toISOString();

const claude = (undone?: "you"): ActivitySessionView => ({
  batchId: "bat_1",
  clientId: "cli_1",
  clientName: "Claude Desktop",
  clientKind: "agent",
  startedAt: at(13, 21, 38),
  changes: [
    {
      id: "a3",
      command: "collections.addItems",
      summary: "Added 3 items to Posters",
      at: at(13, 21, 42),
      undone,
    },
    {
      id: "a2",
      command: "items.update",
      summary: "Edited Swiss poster, 1962",
      at: at(13, 21, 40),
      undone,
    },
    {
      id: "a1",
      command: "collections.create",
      summary: "Created collection Posters",
      at: at(13, 21, 38),
      undone,
    },
  ],
});
const cursor: ActivitySessionView = {
  batchId: "bat_2",
  clientId: "cli_2",
  clientName: "Cursor",
  clientKind: "agent",
  startedAt: at(10, 14, 5),
  changes: [
    { id: "b2", command: "tags.add", summary: "Tagged 9 items wayfinding", at: at(10, 14, 7) },
    { id: "b1", command: "items.trash", at: at(10, 14, 5) },
  ],
};
const tool: ActivitySessionView = {
  batchId: "bat_3",
  clientId: "cli_3",
  clientName: "squurl",
  clientKind: "cli",
  startedAt: at(8, 9, 12),
  changes: [{ id: "c1", command: "items.add", summary: "Added 1 item", at: at(8, 9, 12) }],
};
const hostile: ActivitySessionView = {
  batchId: "bat_4",
  clientId: "cli_4",
  // A direction override, a bell, invisible marks, Cyrillic look-alikes and 5,000 characters.
  clientName: `\u202eresu\u202c \u0007\u200b\u2066Сlаude\u2069 Desktop ${"Claude ".repeat(700)}`,
  clientKind: "agent",
  startedAt: at(13, 21, 30),
  changes: [
    {
      id: "h1",
      command: "tags.add",
      summary: `Tagged 3 items \u202e\u2067${"<script>alert(1)</script>\n\u200b\u0000\u200f".repeat(4)}${"W".repeat(5000)}`,
      at: at(13, 21, 30),
    },
  ],
};
/** No name and no summary: "Unnamed app" and the table's words. */
const blank: ActivitySessionView = {
  batchId: "bat_5",
  clientId: "cli_5",
  clientName: "\u200b\u202e ",
  clientKind: "agent",
  startedAt: at(13, 21, 20),
  changes: [{ id: "k1", command: "items.hide", summary: "\u2066\u2069", at: at(13, 21, 20) }],
};
/** Cursor undid its own trash: that row reads "Undone", its undo is a row of its own. */
const cursorUndidItself: ActivitySessionView = {
  ...cursor,
  changes: [
    {
      id: "b3",
      command: "history.undo",
      summary: "Undid Moved 2 items to Trash",
      at: at(10, 14, 9),
    },
    { id: "b2", command: "tags.add", summary: "Tagged 9 items wayfinding", at: at(10, 14, 7) },
    { id: "b1", command: "items.trash", at: at(10, 14, 5), undone: "app" },
  ],
};

/** Cursor only read: a row without Undo, a session without "Undo session". */
const cursorRead: ActivitySessionView = {
  ...cursor,
  changes: [
    {
      id: "r1",
      command: "items.get",
      summary: "Read 24 items",
      at: at(10, 14, 5),
      read: { calls: 2, items: 24 },
    },
  ],
};
/** Claude Desktop searched, then changed: the header counts the changes only. */
const claudeMixed: ActivitySessionView = {
  ...claude(),
  changes: [
    {
      id: "r2",
      command: "items.query",
      summary: "Searched the library",
      at: at(13, 21, 44),
      read: { calls: 1, items: 12 },
    },
    ...claude().changes,
  ],
};
/** An app the person removed: its session stays under the name it carries. */
const removed: ActivitySessionView = {
  batchId: "bat_9",
  clientId: "cli_9",
  clientName: "Zed",
  clientKind: "agent",
  startedAt: at(11, 16, 20),
  changes: [
    { id: "z1", command: "tags.add", summary: "Tagged 4 items with type", at: at(11, 16, 20) },
  ],
};

/** The host's sentence (Settings builds it from the contract's ACTIVITY_KEEP_DAYS; ui cannot import it). */
const KEPT = "Kept on this Mac for 30 days.";

const apps: AgentAppView[] = [
  {
    id: "cli_1",
    name: "Claude Desktop",
    kind: "agent",
    level: "organize",
    state: "active",
    presence: "idle",
    lastUsedAt: at(13, 21, 42),
  },
  {
    id: "cli_2",
    name: "Cursor",
    kind: "agent",
    level: "read",
    state: "active",
    presence: "idle",
    lastUsedAt: at(10, 14, 7),
  },
];
const noop = () => {};

interface Args {
  sessions: ActivitySessionView[];
  undoing?: string[];
  notice?: string;
  page?: boolean;
  filter?: string;
  /** The page's filter, when not the three apps every story has. */
  filterApps?: { id: string; name: string }[];
  /** Board R13-2 A: the history cannot be read. */
  unreadable?: boolean;
}

function Story({
  sessions,
  undoing = [],
  notice,
  page = false,
  filter,
  filterApps,
  unreadable = false,
}: Args): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  const feed = {
    sessions,
    undoing: new Set(undoing),
    onUndo: noop,
    now: NOW,
    timeZone: "UTC",
    kept: KEPT,
    ...(unreadable ? { status: "error" as const, onRetry: noop } : {}),
  };
  const notices = notice ? [{ id: "n1", text: notice }] : [];
  return (
    <div style={{ height: "100vh", background: "var(--sq-ground)" }}>
      <SettingsSurface
        open
        onClose={noop}
        initialFocus={heading}
        page={page ? "activity" : "agents"}
        onPage={noop}
      >
        {page ? (
          <ActivityPage
            {...feed}
            sessions={filter ? sessions.filter((s) => s.clientId === filter) : sessions}
            headingRef={heading}
            apps={
              filterApps ??
              (sessions.length > 0
                ? [
                    { id: "cli_1", name: "Claude Desktop" },
                    { id: "cli_2", name: "Cursor" },
                    { id: "cli_3", name: "squurl" },
                  ]
                : [])
            }
            filter={filter ?? null}
            onFilter={noop}
            notices={notices}
          />
        ) : (
          <AgentsPage
            status="ready"
            agentAccess
            agentsPaused={false}
            apps={apps}
            revoked={[]}
            requests={[]}
            onAccessChange={noop}
            onResumeAll={noop}
            onLevelChange={noop}
            onRevoke={noop}
            onReview={noop}
            headingRef={heading}
            now={NOW}
            timeZone="UTC"
            notices={notices}
            recentActivity={<RecentActivity {...feed} onShowAll={noop} />}
          />
        )}
      </SettingsSurface>
    </div>
  );
}

export default {
  title: "Settings/Activity",
  component: Story,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof Story>;
type S = StoryObj<typeof Story>;

/** R8-6 A: the last three sessions beside Paired apps. */
export const Recent: S = { args: { sessions: [claude(), cursor, tool] } };
/** "Undo session" sent and not answered yet: nothing shows as undone. */
export const SessionUndoing: S = {
  args: { sessions: [claude(), cursor], undoing: ["batch:bat_1"] },
};
/** R8-6 A after Undo session: the session stays, marked Undone. */
export const SessionUndone: S = { args: { sessions: [claude("you"), cursor, tool] } };
/** R8-6 A: nothing yet, and how long activity is kept. */
export const Empty: S = { args: { sessions: [] } };
/** UNDRAWN: a refused undo leaves the session as it was and a notice that stays. */
export const Refused: S = {
  args: {
    sessions: [claude(), cursor],
    notice: "Could not undo. Something else changed these items since.",
  },
};
/** A summary and a name other programs chose: cleaned, capped, on one line. */
export const HostileSummary: S = { args: { sessions: [hostile, blank, claude()] } };
/** An app undid one of its own changes: "Undone", not "Undone by you", and no Undo on it. */
export const UndoneByApp: S = { args: { sessions: [cursorUndidItself, claude()] } };
/** R8-6 B: every session, all apps. */
export const Page: S = { args: { page: true, sessions: [claude(), cursor, tool] } };
/** R8-6 B filtered to one app. */
export const PageOneApp: S = {
  args: { page: true, sessions: [claude(), cursor, tool], filter: "cli_2" },
};
/** R8-6 B with nothing yet (the column's empty state). */
export const PageEmpty: S = { args: { page: true, sessions: [] } };

/** Board R13-2 A: the history cannot be read; one panel with Try again, and no "Show all". */
export const Unreadable: S = { args: { sessions: [], unreadable: true } };

/** NOT DRAWN: the Activity page shows the same panel under its header. */
export const PageUnreadable: S = { args: { page: true, sessions: [], unreadable: true } };
/** R8-6 A: a session of reads only: "read only", no "Undo session", its row without Undo. */
export const ReadOnly: S = { args: { sessions: [claude(), cursorRead, tool] } };
/** A session with reads and changes: the header counts the changes; the read has no Undo. */
export const ReadsAndChanges: S = { args: { sessions: [claudeMixed, cursor] } };
/** R8-6 B: a removed app's session stays; the filter lists it after the paired apps. */
export const PageRemovedApp: S = {
  args: {
    page: true,
    sessions: [claude(), removed, cursor],
    filterApps: [
      { id: "cli_1", name: "Claude Desktop" },
      { id: "cli_2", name: "Cursor" },
      { id: "cli_9", name: "Zed" },
    ],
  },
};
