import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  ActivityPage,
  type ActivitySessionView,
  type ActivityUndo,
  RecentActivity,
} from "../components/ActivityFeed.tsx";
import { type AgentAppView, AgentsPage } from "../components/AgentsPage.tsx";
import type { BroughtIn } from "../components/activityWords.ts";
import { SettingsSurface } from "../components/Settings.tsx";

// What agents did (board R8-6), in states the mock cannot hold still: an undo on its way, a
// refused undo (UNDRAWN: the page's own notice), a long and hostile summary, and the Activity page
// filtered by app. The clock and time zone are pinned.

declare global {
  interface Window {
    /** Test hook of the long list: `n` more changes, in the newest session or in one of their own. */
    __longActivity?: ((n: number, session: "newest" | "new") => void) | undefined;
  }
}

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
      ...(undone ? { undoneAt: at(13, 21, 50) } : {}),
    },
    {
      id: "a2",
      command: "items.update",
      summary: "Edited Swiss poster, 1962",
      at: at(13, 21, 40),
      undone,
      ...(undone ? { undoneAt: at(13, 21, 50) } : {}),
    },
    {
      id: "a1",
      command: "collections.create",
      summary: "Created collection Posters",
      at: at(13, 21, 38),
      undone,
      ...(undone ? { undoneAt: at(13, 21, 50) } : {}),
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
      summary: "Undid 1 activity.",
      at: at(10, 14, 9),
      undid: { command: "items.trash", summary: "Moved 2 items to the Trash" },
    },
    { id: "b2", command: "tags.add", summary: "Tagged 9 items wayfinding", at: at(10, 14, 7) },
    {
      id: "b1",
      command: "items.trash",
      summary: "Moved 2 items to the Trash",
      at: at(10, 14, 5),
      undone: "app",
      undoneByName: "Cursor",
      undoneAt: at(10, 14, 9),
    },
  ],
};

/** Board R13-2 A (w4): the person undid one change of Claude Desktop's, at 9:50 PM. */
const claudeOneUndone: ActivitySessionView = {
  ...claude(),
  changes: claude().changes.map((c, i) =>
    i === 0 ? { ...c, undone: "you", undoneAt: at(13, 21, 50) } : c,
  ),
};

/** NOT DRAWN: an app's undos by what they carry: the change, its command only, nothing. */
const cursorUndidWords: ActivitySessionView = {
  ...cursor,
  changes: [
    {
      id: "c3",
      command: "history.undo",
      at: at(10, 14, 11),
      undid: { command: "tags.add", summary: "Tagged 9 items wayfinding" },
    },
    { id: "c2", command: "history.undo", at: at(10, 14, 10), undid: { command: "tags.add" } },
    {
      id: "c1",
      command: "history.undo",
      summary: "Undid 1 activity.",
      at: at(10, 14, 9),
      undid: {},
    },
  ],
};

/** Cursor only read: a row without Undo, a session without "Undo Session". */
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

/** Folders that came in, whoever brought them: one row each, by their names (`BROUGHT`). */
const broughtIn = (
  batchId: string,
  items: number,
  minute: number,
  undone: Pick<ActivitySessionView["changes"][number], "undone" | "undoneByName"> | null = null,
  by: Pick<ActivitySessionView, "clientId" | "clientName" | "clientKind"> = {
    clientId: "cli_0",
    clientName: "Squurl",
    clientKind: "app",
  },
): ActivitySessionView => ({
  ...by,
  batchId,
  startedAt: at(13, 21, minute),
  changes: [
    {
      id: `${batchId}_1`,
      command: "moves.start",
      at: at(13, 21, minute),
      whole: { items },
      ...(undone ? { ...undone, undoneAt: at(13, 21, minute + 2) } : {}),
    },
  ],
});
const LONG_FOLDER = "Reference pictures for the garden site, 2016 to 2026";
const BROUGHT = new Map<string, BroughtIn>([
  ["mov_1", { names: ["Work"], given: 1, from: "eagle" }],
  ["mov_2", { names: ["Work"], given: 1, from: "eagle" }],
  ["mov_3", { names: [LONG_FOLDER], given: 1 }],
  ["mov_4", { names: [LONG_FOLDER], given: 1, from: "eagle" }],
  ["mov_5", { names: ["Posters", "Type"], given: 2 }],
]);
const AGENT = { clientId: "cli_1", clientName: "Claude Desktop", clientKind: "agent" } as const;
/** Newest first, with an agent's session between them: what came in, and what of it was undone. */
const FOLDERS: ActivitySessionView[] = [
  broughtIn("mov_1", 99, 44),
  broughtIn("mov_2", 99, 42, { undone: "you" }),
  claudeOneUndone,
  broughtIn("mov_3", 1240, 34, { undone: "you" }),
  broughtIn("mov_4", 12400, 30),
  broughtIn("mov_5", 310, 26, { undone: "app", undoneByName: "Claude Desktop" }, AGENT),
];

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

/** Board R13-2 A (w6): Claude Code connected twice, each row with its pairing date. */
const twinApps = (name = "Claude Code", count = 2): AgentAppView[] => [
  apps[0] as AgentAppView,
  ...[
    { id: "cli_3", level: "organize" as const, pairedAt: at(12, 9, 0), lastUsedAt: at(13, 21, 41) },
    { id: "cli_4", level: "read" as const, pairedAt: at(3, 10, 0), lastUsedAt: at(12, 16, 20) },
    { id: "cli_5", level: "add" as const, pairedAt: at(1, 8, 0) },
  ]
    .slice(0, count)
    .map((t) => ({
      ...t,
      name,
      kind: "agent",
      state: "active" as const,
      presence: "idle" as const,
      nameShared: true,
    })),
];
const twinSession = (name = "Claude Code"): ActivitySessionView => ({
  batchId: "bat_3",
  clientId: "cli_3",
  clientName: name,
  clientKind: "agent",
  startedAt: at(13, 21, 40),
  pairedAt: at(12, 9, 0),
  changes: [
    { id: "d2", command: "tags.add", summary: "Tagged 4 items grid", at: at(13, 21, 41) },
    {
      id: "d1",
      command: "collections.addItems",
      summary: "Added 4 items to Typography",
      at: at(13, 21, 40),
    },
  ],
});
/** A name of 120 characters, the longest `clients.update` takes. */
const LONG_NAME = `Claude Code ${"for the garden site and the shop ".repeat(4)}`.slice(0, 120);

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
  /** The paired apps, when not the two every story has. */
  paired?: AgentAppView[];
  /** A row's menu or the Rename dialog, open. */
  open?: { menu?: string; rename?: string };
  onUndo?: (target: ActivityUndo) => void;
  /** What folders came in, by the batch. */
  brought?: ReadonlyMap<string, BroughtIn>;
}

function Story({
  sessions,
  undoing = [],
  notice,
  page = false,
  filter,
  filterApps,
  unreadable = false,
  paired = apps,
  open,
  onUndo = noop,
  brought,
}: Args): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  const feed = {
    sessions,
    undoing: new Set(undoing),
    onUndo,
    now: NOW,
    timeZone: "UTC",
    kept: KEPT,
    brought,
    ...(unreadable ? { status: "error" as const, onRetry: () => undefined } : {}),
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
            apps={paired}
            revoked={[]}
            requests={[]}
            onAccessChange={noop}
            onResumeAll={noop}
            onLevelChange={noop}
            onRevoke={noop}
            onRename={noop}
            initialOpen={open}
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

/** The Agents page: the last session alone, and the way to all of them. */
export const Recent: S = { args: { sessions: [claude(), cursor, tool] } };
/** "Undo Session" sent and not answered yet: nothing shows as undone. */
export const SessionUndoing: S = {
  args: { page: true, sessions: [claude(), cursor], undoing: ["batch:bat_1"] },
};
/** R8-6 A after Undo session: the session stays, marked Undone. */
export const SessionUndone: S = { args: { page: true, sessions: [claude("you"), cursor, tool] } };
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
export const HostileSummary: S = { args: { page: true, sessions: [hostile, blank, claude()] } };
/** An app undid one of its own changes: "Undone", not "Undone by you", and no Undo on it. */
export const UndoneByApp: S = { args: { page: true, sessions: [cursorUndidItself, claude()] } };

/** Board R13-2 A (w4): the person's undo on its change, an app's own undo as its own row. */
export const UndoByAppAndYou: S = {
  args: { page: true, sessions: [claudeOneUndone, cursorUndidItself] },
};

/** Board R13-2 A (w6): one app connected twice; the line under the rows, the menu with Rename…. */
export const Twins: S = {
  args: {
    sessions: [twinSession(), claudeOneUndone],
    paired: twinApps(),
    open: { menu: "cli_4" },
  },
};

/** Board R13-2 A (w7): Rename… opens holding the current name, with its pairing date and access. */
export const TwinsRename: S = {
  args: {
    sessions: [twinSession(), claudeOneUndone],
    paired: twinApps(),
    open: { rename: "cli_4" },
  },
};

/** NOT DRAWN: three apps with one name. */
export const Triplets: S = {
  args: { sessions: [twinSession(), claudeOneUndone], paired: twinApps("Claude Code", 3) },
};

/** NOT DRAWN: twins named with 120 characters: the rows, the line, the header and the dialog cut it. */
export const TwinsLongName: S = {
  args: {
    sessions: [twinSession(LONG_NAME)],
    paired: twinApps(LONG_NAME),
    open: { rename: "cli_3" },
  },
};

/** NOT DRAWN: a refused rename leaves the page's notice, as a refused level change does. */
export const RenameRefused: S = {
  args: {
    sessions: [twinSession(), claudeOneUndone],
    paired: twinApps(),
    notice: "Could not rename Claude Code. The service did not answer.",
  },
};

/** NOT DRAWN: an app's undo without the change's words, and without its command. */
export const UndidWords: S = { args: { sessions: [cursorUndidWords] } };
/** R8-6 B: every session, all apps. */
export const Page: S = { args: { page: true, sessions: [claude(), cursor, tool] } };
/** R8-6 B filtered to one app. */
export const PageOneApp: S = {
  args: { page: true, sessions: [claude(), cursor, tool], filter: "cli_2" },
};
/** R8-6 B with nothing yet (the column's empty state). */
export const PageEmpty: S = { args: { page: true, sessions: [] } };

/** Board R13-2 A: the history cannot be read; one panel with Try again, and no "Show All". */
export const Unreadable: S = { args: { sessions: [], unreadable: true } };

/** NOT DRAWN: the Activity page shows the same panel under its header. */
export const PageUnreadable: S = { args: { page: true, sessions: [], unreadable: true } };
/** Folders and an Eagle library that came in, two of them undone, and an agent's session between. */
export const PageFolders: S = {
  args: { page: true, sessions: FOLDERS, brought: BROUGHT },
  tags: ["snap-width-1440"],
};
/** The same in the narrowest window: the names keep their room, and who undid it is under them. */
export const PageFoldersNarrow: S = {
  args: { page: true, sessions: FOLDERS, brought: BROUGHT },
  tags: ["snap-width-720", "snap-height-820"],
};

/** R8-6 A: a session of reads only: "read only", no "Undo Session", its row without Undo. */
export const ReadOnly: S = { args: { page: true, sessions: [claude(), cursorRead, tool] } };
/** A session with reads and changes: the header counts the changes; the read has no Undo. */
export const ReadsAndChanges: S = { args: { page: true, sessions: [claudeMixed, cursor] } };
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

const APPS = ["Claude Desktop", "Cursor", "Zed"];
/** One session of the long list, its newest change first, ending with number `first`. */
function longSession(first: number, n: number): ActivitySessionView {
  const time = (i: number) => new Date(NOW - 40 * 86_400_000 + i * 60_000).toISOString();
  const app = Math.floor(first / 7) % APPS.length;
  return {
    batchId: `long_${first}`,
    clientId: `cli_${app + 1}`,
    clientName: APPS[app] as string,
    clientKind: "agent",
    startedAt: time(first),
    changes: Array.from({ length: n }, (_, k) => {
      const i = first + n - 1 - k;
      // One session only read for a while.
      const read = first === LONG_READS && k > 4 && k < 65;
      return {
        id: `long_change_${i}`,
        command: read ? "items.get" : "tags.add",
        summary: read ? `Read ${i} items` : `Tagged item ${i} with wayfinding`,
        at: time(i),
        ...(read ? { read: { calls: 1, items: i } } : {}),
      };
    }),
  };
}
/** Where the session with sixty reads in a row begins. */
const LONG_READS = 4510;
/** 5,000 changes: sessions of 1, 9, 90 and 400, over and over. */
function longHistory(): ActivitySessionView[] {
  const sessions: ActivitySessionView[] = [];
  for (let from = 0; from < 5000; )
    for (const n of [1, 9, 90, 400]) {
      sessions.unshift(longSession(from, n));
      from += n;
    }
  return sessions;
}

function LongStory(): ReactElement {
  const [sessions, setSessions] = useState(longHistory);
  const next = useRef(sessions.reduce((n, s) => n + s.changes.length, 0));
  useEffect(() => {
    window.__longActivity = (n, session) => {
      const more = longSession(next.current, n);
      next.current += n;
      flushSync(() =>
        setSessions((was) => {
          const [first, ...rest] = was;
          if (session === "new" || !first) return [more, ...was];
          return [{ ...first, changes: [...more.changes, ...first.changes] }, ...rest];
        }),
      );
    };
    return () => {
      window.__longActivity = undefined;
    };
  }, []);
  const undo = (t: ActivityUndo) =>
    setSessions((was) =>
      was.map((s) =>
        (t.kind === "batch" ? s.batchId === t.id : s.changes.some((c) => c.id === t.id))
          ? {
              ...s,
              changes: s.changes.map((c) =>
                !c.read && (t.kind === "batch" || c.id === t.id) ? { ...c, undone: "you" } : c,
              ),
            }
          : s,
      ),
    );
  return <Story sessions={sessions} page onUndo={undo} />;
}
/** 5,000 changes, of which only those in view are drawn. */
export const Long: S = { render: () => <LongStory />, args: { sessions: [] }, tags: ["no-snap"] };
