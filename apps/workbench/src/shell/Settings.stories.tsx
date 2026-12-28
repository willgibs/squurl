// Settings on the mock core: Agents, one story per state the boards draw (R4-AgentSettings), plus
// long and hostile names; General, Browser and About (R11-4). The page is rendered on its own (it fills the window), with the clock
// and time zone pinned so "last used" never drifts. The interaction tests use App/Settings in app.
import type { AgentAppSetup, BackupFailure, BackupState, ClientID, Event } from "@squurl/api/types";
import { type HostServices, PreferencesProvider, type UpdateState } from "@squurl/app";
import { Settings } from "@squurl/app/settings";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import {
  MOCK_BROWSERS_EACH_STATE,
  MOCK_LONG_LIBRARY_PATH,
  MOCK_PHONE_FOLDER,
  MOCK_WATCHED_FOLDERS,
  MockLibrary,
  type WatchedFolderFixture,
} from "@squurl/core-mock";
import { type ConnectApp, createToastManager, type SettingsPage, ToastProvider } from "@squurl/ui";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ComponentProps, useEffect, useState } from "react";
import { drawnIcon } from "./drawnIcons.ts";
import { storyMediaUrl, storyPreferences, withFakeHost } from "./fakeHost.ts";
import { APACHE_LICENSES, LONG_LICENSES } from "./licensesFixture.ts";
import { type TagsFixture, tagsLibrary } from "./tagsFixture.ts";

/** Friday 13 November 2026, 21:45 UTC. */
const NOW = Date.UTC(2026, 10, 13, 21, 45);
const MINUTE = 60_000;
/** 64 characters (the contract's longest) with a bell (U+0007) inside. */
const LONG_BROWSER_NAME = `Ember Browser Developer Edition \u0007with a very long name, 64 chars`;
const DAY = 86_400_000;

interface App {
  name: string;
  label: string;
  kind?: "agent" | "cli";
  scopes?: ("read" | "add" | "organize" | "canvas")[];
  /** What started it, as macOS would say. */
  app?: AgentAppSetup;
  /** Keep a session open. */
  connected?: boolean;
  /** It ran a command just now. */
  working?: boolean;
  /** Minutes before NOW it was last used. */
  usedAgo?: number;
  revoked?: boolean;
  /** Paused on its own (R8-1). */
  paused?: boolean;
  /** Made a collection of this name before the page reads its history (needs Organize). */
  made?: string;
}

interface Setup {
  access?: boolean;
  paused?: boolean;
  apps?: App[];
  /** Names of apps asking to connect. */
  asking?: string[];
  /** The Connect an app panel held open (R8-3 B): the app picked and a copy state. */
  connect?: { app: ConnectApp; copy?: "copied" | "refused" };
  /** clients.setupText never answers (the text on its way) or fails. */
  setupText?: "hold" | "fail";
  /** The helper somewhere with a long path: the core's text names it. */
  helperPath?: string;
  /** The page shown (default Agents). */
  page?: SettingsPage;
  /** library.storage: the longest path, or no size measured yet. */
  storage?: "long-path" | "not-measured";
  /** How the daily copies are doing (General's Backups row); absent, one was made this morning. */
  backup?: BackupState;
  /** extension.browsers: one browser in each state (R11-4 w2), or none found. */
  browsers?: "each" | "none" | "long-name" | "unnamed";
  /** The app runs from a temporary place: no browser can be turned on or off (w6). */
  blocked?: boolean;
  /** The host has icons (drawn ones), of all but Arc, which is not on this Mac. */
  icons?: boolean;
  /** extension.setBrowser never answers, or is refused as the core refuses it. */
  setBrowser?: "hold" | "fail";
  /** The story turns this browser's switch once the page shows (a change on its way, a refusal). */
  turn?: string;
  /** The shell's update state (the fake host's); absent, no host for updates (a browser). */
  update?: Partial<UpdateState>;
  /** About's list of what changed, open. */
  whatsNew?: boolean;
  /**
   * About's host for the licenses: a list of seventeen (default), none found, one very long
   * license, a file the host cannot read, or no host member at all (a browser).
   */
  licenses?: "list" | "empty" | "long" | "apache" | "refused" | "none";
  /** About's open-source licenses, open from the start. */
  licensesOpen?: boolean;
  /** Copy details reads "Copied" from the start. */
  detailsCopied?: boolean;
  /** Copy details goes through the page's own clipboard (a test replaces it), not a stand-in. */
  realCopy?: boolean;
  /** Capture (R16-1): the folders watched, the iPhone's state and iCloud Drive. */
  capture?: Capture;
  /** Tags (R16-2): a library given whole whose saves carry tags; absent, no tags. */
  tags?: TagsFixture;
  /** tags.delete is refused before the mock sees it (the page's notice, NOT DRAWN). */
  refuseDelete?: boolean;
  /** history.list is refused before the mock sees it: Recent activity cannot be read. */
  refuseHistory?: boolean;
  /**
   * Pressed in order once the page shows (accessible names); the picture waits for `until`.
   * "focus:<name>" focuses instead; "type:<text>" types into the focused field; "enter" presses
   * Return there.
   */
  press?: string[];
  /** What the folder panel answers for the presses (a path under the mock's home, or `/`). */
  folder?: string;
  /** A selector the picture waits for after the presses. */
  until?: string;
  /** The window's clock instead of NOW (Capture's times). */
  clock?: number;
}

interface Capture {
  folders?: "two" | "three" | "missing-and-refused" | "sixteen" | "unnamed";
  phone?: "waiting" | "set";
  iCloudDrive?: "off";
}

/** Tuesday 8 December 2026, 9:14 AM UTC: two minutes after the board's last arrival. */
const CAPTURE_NOW = Date.UTC(2026, 11, 8, 9, 14);
const [SHOTS, LONG, MISSING] = MOCK_WATCHED_FOLDERS as [
  WatchedFolderFixture,
  WatchedFolderFixture,
  WatchedFolderFixture,
];
/** A folder macOS does not let Squurl read (NOT DRAWN: the missing row's form, its own sentence). */
const REFUSED: WatchedFolderFixture = {
  id: "wf_01JEZ0000000000000000000D5" as WatchedFolderFixture["id"],
  path: "~/Downloads/Inspiration",
  displayPath: "~/Downloads/Inspiration",
  name: "Inspiration",
  after: "leave",
  kind: "folder",
  state: "denied",
  lastArrivedAt: "2026-12-02T15:20:00.000Z",
  added: 9,
  screenshots: false,
};
const CAPTURE_FOLDERS: Record<NonNullable<Capture["folders"]>, WatchedFolderFixture[]> = {
  // One set to Move It to the Trash, one the screenshot folder with its line.
  two: [
    { ...SHOTS, after: "leave" },
    { ...LONG, after: "trash" },
  ],
  three: [SHOTS, LONG, MISSING],
  "missing-and-refused": [SHOTS, MISSING, REFUSED],
  // A name from outside that nothing is left of after cleaning (an override and a zero width).
  unnamed: [SHOTS, { ...LONG, name: "\u202e\u200b" }],
  sixteen: Array.from({ length: 16 }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return {
      ...LONG,
      id: `wf_01JEZ00000000000000000W0${n}` as WatchedFolderFixture["id"],
      path: `~/Watch/${n}`,
      displayPath: `~/Watch/${n}`,
      name: n,
      added: 0,
      lastArrivedAt: undefined,
    } as WatchedFolderFixture;
  }),
};

/** The iPhone set up: waiting for a first save, or "Last arrived 2 minutes ago · 14 items". */
function phoneFixture(state: Capture["phone"]): WatchedFolderFixture[] {
  if (state === "waiting") {
    const { lastArrivedAt: _, ...rest } = MOCK_PHONE_FOLDER;
    return [{ ...rest, added: 0 }];
  }
  if (state === "set") {
    return [
      {
        ...MOCK_PHONE_FOLDER,
        added: 14,
        lastArrivedAt: new Date(CAPTURE_NOW - 2 * MINUTE).toISOString(),
      },
    ];
  }
  return [];
}

/** Up to date, checked at 9:12 this morning (the board's time). */
const UPDATE_IDLE: UpdateState = {
  phase: "idle",
  reason: null,
  automatic: true,
  current: "1.0",
  available: null,
  lastChecked: "2026-11-13T09:12:00.000Z",
  error: null,
  noteDismissed: false,
  updatedFrom: null,
};
/** A version from a hostile feed: a direction override, a control character, 40 characters. */
const HOSTILE_VERSION = `\u202E1.1\u0007${"9".repeat(34)}\u202C`;

/** What the core says when it cannot read its list of paired apps (CONFLICT registry_unavailable). */
const REGISTRY_UNREADABLE =
  "Squurl cannot read its list of paired apps. Open Settings › Agents to fix it.";

const noReveal = () => Promise.resolve();

const noCopy = () => Promise.resolve(true);

const toasts = createToastManager();
/** The shell's part: a change that says so gets a toast with Undo (its undo log is not here). */
const sayChanged: NonNullable<ComponentProps<typeof Settings>["onChanged"]> = (_, said) => {
  if (said) toasts.add({ title: said.title, actionProps: { children: "Undo" } });
};

function SettingsStory({
  access = true,
  paused = false,
  apps = [],
  asking = [],
  connect,
  setupText,
  helperPath,
  page = "agents",
  storage,
  backup,
  browsers,
  blocked = false,
  setBrowser,
  turn,
  update,
  whatsNew = false,
  licenses = "list",
  licensesOpen = false,
  detailsCopied = false,
  realCopy = false,
  capture,
  press,
  folder,
  until,
  clock,
  tags,
  refuseDelete = false,
  refuseHistory = false,
  icons = false,
}: Setup) {
  const [host] = useState<HostServices>(() => {
    const base = {
      mediaUrl: storyMediaUrl,
      revealLibrary: noReveal,
      revealApp: noReveal,
      ...(icons ? { appIcon: drawnIcon } : {}),
    };
    // General's Appearance: recorded, never applied, and kept in memory for the story only.
    if (page === "general") {
      const fake = withFakeHost(base, update ? { ...UPDATE_IDLE, ...update } : undefined);
      return { ...fake, preferences: storyPreferences() };
    }
    if (page === "about") {
      if (licenses === "none") return base;
      const fake = withFakeHost(base);
      if (window.__hostMock) {
        if (licenses === "empty") window.__hostMock.licenses = [];
        if (licenses === "long") window.__hostMock.licenses = LONG_LICENSES;
        if (licenses === "apache") window.__hostMock.licenses = APACHE_LICENSES;
        if (licenses === "refused") window.__hostMock.refuse = "licenses";
      }
      return fake;
    }
    if (update) return withFakeHost(base, { ...UPDATE_IDLE, ...update });
    if (page !== "capture") return base;
    // Capture's folder panel and Show in Finder: the recording host, never the Mac's.
    const fake = withFakeHost(base);
    if (window.__hostMock && folder) {
      window.__hostMock.folder = folder.startsWith("~") ? `/Users/you${folder.slice(1)}` : folder;
    }
    return fake;
  });
  const [client] = useState(() => {
    // Requests are made "a moment ago": the mock clock starts just before NOW.
    const lib = new MockLibrary({
      items: 0,
      seed: 9,
      agentAccess: true,
      startTime: NOW - MINUTE,
      ...(tags ? { library: tagsLibrary(tags) } : {}),
    });
    const working: { id: ClientID; name: string }[] = [];
    const made: Promise<unknown>[] = [];
    for (const a of apps) {
      const c = lib.connect({
        kind: a.kind ?? "agent",
        name: a.name,
        label: a.label,
        scopes: a.scopes ?? ["read"],
        ...(a.app ? { app: a.app } : {}),
      });
      const row = lib.service.records.get(c.client.id);
      if (row && a.usedAgo !== undefined) row.lastSeenAt = NOW - a.usedAgo * MINUTE;
      if (row && a.revoked) row.state = "revoked";
      if (row && a.paused) row.paused = true;
      if (a.made) {
        const own = createCoreClient(inProcessTransport(c));
        made.push(own.call("collections.create", { name: a.made }));
      }
      if (!a.connected) c.close();
      if (a.working) working.push({ id: c.client.id, name: a.name });
    }
    for (const name of asking) {
      const app = icons && name === "VS Code" ? { app: "vscode" as const } : {};
      lib.connect({ kind: "agent", name, state: "pending", ...app });
    }
    // The board's numbers (R11-4, w1).
    lib.service.storage = {
      displayPath: storage === "long-path" ? MOCK_LONG_LIBRARY_PATH : "~/Pictures/Squurl Library",
      ...(storage === "not-measured" ? {} : { bytes: 4_200_000_000 }),
    };
    if (backup) lib.backup = backup;
    lib.service.appInfo = { version: "1.0.0", build: "214" };
    lib.service.agentAccess = access;
    lib.service.agentsPaused = paused;
    if (browsers === "none") lib.service.browsers = [];
    if (browsers === "each" || browsers === "long-name" || browsers === "unnamed") {
      // The board's line for the browser that is on: a save today at 14:02.
      lib.service.browsers = MOCK_BROWSERS_EACH_STATE.map((b) =>
        b.id === "chrome"
          ? {
              ...b,
              extensionSeenAt: new Date(NOW - 5 * MINUTE).toISOString(),
              lastSaveAt: new Date(Date.UTC(2026, 10, 13, 14, 2)).toISOString(),
            }
          : { ...b },
      );
      // A name from outside: 64 characters, with a bell in it (cleaned, cut before the switch).
      if (browsers === "long-name") {
        lib.service.browsers.push({
          id: "chromium",
          name: LONG_BROWSER_NAME,
          enabled: true,
          extensionSeenAt: new Date(NOW - 5 * MINUTE).toISOString(),
        });
      }
      // A name from outside that nothing is left of after cleaning, never connected.
      if (browsers === "unnamed") {
        lib.service.browsers.push({ id: "chromium", name: "\u202e\u200b", enabled: false });
      }
    }
    if (blocked) lib.service.browsersBlocked = "transient_place";
    if (capture) {
      lib.service.folders.set([
        ...(capture.folders ? CAPTURE_FOLDERS[capture.folders] : []),
        ...phoneFixture(capture.phone),
      ]);
      if (capture.iCloudDrive) lib.service.folders.iCloudDrive = capture.iCloudDrive;
    }
    const real = createCoreClient(inProcessTransport(lib.connect()));
    // A working app: the activity event it sent a moment ago, replayed to the page's store.
    const c: CoreClient = {
      call: ((command: string, ...args: unknown[]) => {
        if (command === "history.list" && refuseHistory) {
          return Promise.reject(new Error("The service did not answer"));
        }
        if (command === "tags.delete" && refuseDelete) {
          return Promise.reject(new Error("The service did not answer"));
        }
        // Held or refused before the mock sees it: nothing changes in the core.
        if (command === "extension.setBrowser" && setBrowser) {
          return setBrowser === "hold"
            ? new Promise(() => {})
            : Promise.reject(new Error(REGISTRY_UNREADABLE));
        }
        const call = () =>
          (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
        // The apps' own changes are in the history before the page first reads it.
        const result = made.length > 0 ? Promise.all(made).then(call) : call();
        if (command !== "clients.setupText") return result;
        if (setupText === "hold") return new Promise(() => {});
        if (setupText === "fail") {
          return Promise.reject(new Error("The helper is missing from the app bundle."));
        }
        if (!helperPath) return result;
        // The real core fills in wherever the helper is; the mock always names one place.
        return result.then((r) => {
          const t = r as { text: string; helperPath: string };
          return { ...t, text: t.text.replaceAll(t.helperPath, helperPath), helperPath };
        });
      }) as CoreClient["call"],
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
      subscribe: (fn) => {
        const off = real.subscribe(fn);
        for (const w of working) {
          const event: Event = {
            event: "agent.activity",
            at: new Date(NOW).toISOString(),
            clientId: w.id,
            clientName: w.name,
            clientKind: "agent",
            command: "items.update",
          };
          queueMicrotask(() => fn(event));
        }
        return off;
      },
    };
    return c;
  });
  // Turns one switch once the page shows; the screenshot waits until its answer is drawn.
  const [driving, setDriving] = useState(turn !== undefined);
  useEffect(() => {
    if (turn === undefined) return;
    let live = true;
    const find = () =>
      document.querySelector<HTMLElement>(`[role="switch"][aria-label="${turn}, extension"]`);
    void (async () => {
      while (live && !find()) await new Promise((r) => requestAnimationFrame(r));
      find()?.click();
      while (live && !document.querySelector(`[role="alert"], [aria-busy="true"]`)) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      if (live) setDriving(false);
    })();
    return () => {
      live = false;
    };
  }, [turn]);
  // Presses the named controls in order once each shows; the picture waits for `until`.
  const [pressing, setPressing] = useState(press !== undefined);
  useEffect(() => {
    if (!press) return;
    let live = true;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const find = (name: string) =>
      [...document.querySelectorAll<HTMLElement>("button, [role='menuitem'], input")].find(
        (el) => (el.getAttribute("aria-label") ?? el.textContent?.trim()) === name,
      );
    void (async () => {
      for (const step of press) {
        // Typing and Return wait for a field to hold focus (the rename field opens a frame later).
        if (step.startsWith("type:") || step === "enter") {
          while (live && !(document.activeElement instanceof HTMLInputElement)) await frame();
        }
        const field = document.activeElement;
        if (step.startsWith("type:") && field instanceof HTMLInputElement) {
          // As a person types: the value setter, then an input event React hears.
          const proto = Object.getPrototypeOf(field) as object;
          Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, step.slice(5));
          field.dispatchEvent(new Event("input", { bubbles: true }));
          await frame();
          continue;
        }
        if (step === "enter" && field instanceof HTMLElement) {
          const down = { key: "Enter", bubbles: true, cancelable: true };
          field.dispatchEvent(new KeyboardEvent("keydown", down));
          await frame();
          continue;
        }
        // "focus:<name>" moves focus there (a tip shows on keyboard focus) instead of clicking.
        const name = step.replace(/^focus:/, "");
        while (live && !find(name)) await frame();
        if (step.startsWith("focus:")) find(name)?.focus({ focusVisible: true } as FocusOptions);
        else find(name)?.click();
      }
      while (live && until && !document.querySelector(until)) await frame();
      for (let i = 0; i < 3; i++) await frame();
      if (live) setPressing(false);
    })();
    return () => {
      live = false;
    };
  }, [press, until]);
  return (
    <div style={{ height: "100vh", background: "var(--sq-ground)" }}>
      {/* In the app Settings sits inside the shell's toasts ("Removed <app>"). */}
      <ToastProvider toastManager={toasts}>
        <PreferencesProvider host={host.preferences}>
          <Settings
            client={client}
            host={host}
            onChanged={sayChanged}
            initialOpen
            initialPage={page}
            initialWhatsNew={whatsNew}
            initialLicenses={licensesOpen}
            initialDetailsCopied={detailsCopied}
            {...(realCopy ? {} : { copyDetails: noCopy })}
            itemCount={1284}
            inboxCount={38}
            now={clock ?? NOW}
            timeZone="UTC"
            workingMs={DAY}
            copyText={noCopy}
            {...(connect ? { initialPanel: { connect } } : {})}
          />
        </PreferencesProvider>
      </ToastProvider>
      {driving || pressing ? <span data-settling="" hidden /> : null}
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
  scopes: ["read", "add", "organize", "canvas"],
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
/**
 * Apps with their own icons, drawn here. One that calls itself Cursor and was started by nothing known
 * keeps its letter, and so does a paused one's dimmed row its icon.
 */
export const OwnIcons: Story = {
  args: {
    icons: true,
    apps: [
      { ...claude, app: "claude_desktop" },
      { ...cursor, app: "cursor", paused: true },
      { ...cursor, label: "cursor-2" },
      tool,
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

/** The window at its smallest (720): one column, twins and a 40-character name on one line each. */
export const AgentsNarrow: Story = {
  args: {
    apps: [
      claude,
      { name: "Claude Code", label: "claude-code", kind: "cli", connected: true, usedAgo: 12 },
      { name: "Claude Code", label: "claude-code-2", kind: "cli", usedAgo: 4 * 24 * 60 },
      {
        name: "Moodboard Research Assistant for Studios",
        label: "moodboard",
        connected: true,
        working: true,
        usedAgo: 1,
      },
      { ...cursor, paused: true },
    ],
  },
  tags: ["snap-width-720"],
};
/** At 720, Recent activity cannot be read: its panel under Paired apps. */
export const AgentsNarrowFeedUnreadable: Story = {
  args: { apps: [claude, cursor], refuseHistory: true },
  // Tall enough to show the feed's panel under the rules.
  tags: ["snap-width-720", "snap-height-1200"],
};
/** At 720, no apps paired: the empty panel, then Recent activity under it. */
export const AgentsNarrowNoApps: Story = { args: {}, tags: ["snap-width-720"] };
/** The Activity page at 720: the Show filter of two apps under the intro. */
export const ActivityNarrow: Story = {
  args: {
    page: "activity",
    apps: [
      { ...claude, working: false, made: "Moodboard" },
      {
        ...cursor,
        scopes: ["read", "add", "organize", "canvas"],
        connected: true,
        made: "References",
      },
    ],
  },
  tags: ["snap-width-720"],
};

/** R8-3 B: "Connect an App" beside Paired apps, with one app paired as the board draws. */
const one = { apps: [{ ...claude, working: false }] };
/** R8-3 B: the panel, Claude Desktop picked. */
export const ConnectClaudeDesktop: Story = {
  args: { ...one, connect: { app: "claude_desktop" } },
};
export const ConnectClaudeCode: Story = { args: { ...one, connect: { app: "claude_code" } } };
export const ConnectCursor: Story = { args: { ...one, connect: { app: "cursor" } } };
export const ConnectVSCode: Story = { args: { ...one, connect: { app: "vscode" } } };
/** R8-3 B after copying: Copy reads Copied (2 s in the app; held here) and says what is next. */
export const ConnectCopied: Story = {
  args: { ...one, connect: { app: "claude_code", copy: "copied" } },
};
/** NOT DRAWN: the text is on its way; the block keeps its size. */
export const ConnectLoading: Story = {
  args: { ...one, connect: { app: "claude_desktop" }, setupText: "hold" },
};
/** NOT DRAWN: clients.setupText failed. */
export const ConnectFailed: Story = {
  args: { ...one, connect: { app: "claude_desktop" }, setupText: "fail" },
};
/** NOT DRAWN: the system refused the copy; the text stays selectable. */
export const ConnectCopyRefused: Story = {
  args: { ...one, connect: { app: "cursor", copy: "refused" } },
};
/** Squurl in a deep folder: the text and the helper line wrap inside the panel. */
export const ConnectLongPath: Story = {
  args: {
    ...one,
    connect: { app: "claude_code" },
    helperPath: `/Users/you/${"Very Long Folder Name/".repeat(8)}Squurl.app/Contents/Helpers/squurl`,
  },
};
/** The longest path a Mac allows (1,024 characters): it breaks anywhere; the panel's body scrolls. */
export const ConnectLongestPath: Story = {
  args: {
    ...one,
    connect: { app: "claude_desktop" },
    helperPath: `/Users/you/${"Design Library Folder/".repeat(44)}Moodboards/Squurl.app/Contents/Helpers/squurl`,
  },
};
/** For the interaction tests: a text of about 100,000 characters with a direction override in it. */
export const ConnectHostileText: Story = {
  args: {
    ...one,
    connect: { app: "claude_desktop" },
    helperPath: `/Applications/\u202E${"Folder ".repeat(14_300)}/squurl`,
  },
  tags: ["no-snap"],
};

/** R16-3: General, with the board's library; Appearance as the Mac is set (SHOW WILL). */
export const General: Story = { args: { page: "general" } };
/** Light chosen. */
export const GeneralLight: Story = { args: { page: "general", press: ["Light"] } };
/** Dark chosen: under a light story the control's state is plain (SHOW WILL, light). */
export const GeneralDark: Story = { args: { page: "general", press: ["Dark"] } };
/** The window at its smallest width today (640): the control keeps its width (SHOW WILL, dark). */
export const GeneralNarrow: Story = { args: { page: "general" }, tags: ["snap-width-640"] };
/** General before the first walk of the library has ended: no size yet. */
export const GeneralNotMeasured: Story = { args: { page: "general", storage: "not-measured" } };
/** General with the longest path library.storage gives (1,024 characters). */
export const GeneralLongPath: Story = { args: { page: "general", storage: "long-path" } };
/** The Backups row before the first copy. */
export const GeneralNeverBackedUp: Story = { args: { page: "general", backup: {} } };
/** The last copy is some days old: the Mac was off, or copies fail and it is too soon to say. */
export const GeneralBackedUpEarlier: Story = {
  args: { page: "general", backup: { lastAt: "2026-11-02T14:12:00.000Z" } },
};
const failing = (reason: BackupFailure["reason"], bytesNeeded?: number): BackupState => ({
  lastAt: "2026-11-09T14:12:00.000Z",
  failing: {
    since: "2026-11-10T14:13:00.000Z",
    reason,
    ...(bytesNeeded === undefined ? {} : { bytesNeeded }),
  },
});
/** Copies have failed for three days: the disk is too full. */
export const GeneralBackupNoRoom: Story = {
  args: { page: "general", backup: failing("no_room", 214_300_000) },
};
/** They cannot be written: the longest words, in the narrowest window. */
export const GeneralBackupNoAccess: Story = {
  args: { page: "general", backup: failing("no_access") },
  tags: ["snap-width-640"],
};
/** They fail, and nothing says why. */
export const GeneralBackupFailed: Story = {
  args: { page: "general", backup: failing("failed") },
};
/** R11-4 w3: About, as far as it is built, with What's new (R13-3 A). */
export const About: Story = { args: { page: "about" } };
/** R13-3 A w2: About's list of what changed, in place (release/changes.json as shipped). */
/** The Details box and its button are not on the board: as built. */
export const AboutNarrow: Story = { args: { page: "about" }, tags: ["snap-width-640"] };
/** "Copied" after a press of Copy details (not on the board). */
export const AboutCopied: Story = { args: { page: "about", detailsCopied: true } };
/** A browser: the host has no licenses, so About has no such row. */
export const AboutNoLicenses: Story = { args: { page: "about", licenses: "none" } };
/** R13-3 A w3: the libraries, in place. */
export const Licenses: Story = { args: { page: "about", licensesOpen: true } };
/** One license unfolded, as the board draws its first row. */
export const LicensesUnfolded: Story = {
  args: {
    page: "about",
    licensesOpen: true,
    press: ["lattice-ui4.0.2MIT License"],
    until: ".sq-licenses-text",
  },
};
/** The same text at the window's narrowest: paragraphs, with no short second lines. */
export const LicensesUnfoldedNarrow: Story = {
  ...LicensesUnfolded,
  tags: ["snap-width-640"],
};
/** An Apache-2.0 excerpt, indented as the file is, unfolded: sections and (a) items kept apart. */
export const LicensesApache: Story = {
  args: {
    page: "about",
    licensesOpen: true,
    licenses: "apache",
    press: ["thread-queue4.4.0Apache License 2.0"],
    until: ".sq-licenses-text",
  },
};
/** The file could not be read: the sentence in place of the box (not on the board). */
export const LicensesRefused: Story = {
  args: { page: "about", licensesOpen: true, licenses: "refused" },
};
/** A file with no packages: no box, "0 libraries." (not on the board). */
export const LicensesNone: Story = {
  args: { page: "about", licensesOpen: true, licenses: "empty" },
};
/** A license of 400 lines, and a package name too long for its row (not on the board). */
export const LicensesLong: Story = {
  args: {
    page: "about",
    licensesOpen: true,
    licenses: "long",
    press: [
      "an-open-source-library-with-a-very-long-package-name-that-cannot-fit-in-its-row12.0.0-beta.17MIT License",
    ],
    until: ".sq-licenses-text",
  },
};
/** For the interaction tests: Copy details goes through the page's clipboard, which they replace. */
export const AboutRealCopy: Story = { args: { page: "about", realCopy: true }, tags: ["no-snap"] };
export const AboutWhatsNew: Story = { args: { page: "about", whatsNew: true } };

/** Round 16 A: up to date, last checked this morning. */
export const UpdatesUpToDate: Story = { args: { page: "general", update: {} } };
/** Round 16 A: a check under way; a small spinner in place of Check now. */
export const UpdatesChecking: Story = { args: { page: "general", update: { phase: "checking" } } };
/** Round 16 A, with round 18's order: the ready row first. */
export const UpdatesReady: Story = {
  args: { page: "general", update: { phase: "ready", available: "1.1" } },
};
/** Round 16 A: automatic checks off. */
export const UpdatesAutomaticOff: Story = {
  args: { page: "general", update: { automatic: false, lastChecked: "2026-10-30T09:12:00.000Z" } },
};
/** Round 16 A: the check failed (squurl.com could not be reached). */
export const UpdatesCheckFailed: Story = {
  args: { page: "general", update: { phase: "failed", error: "offline" } },
};
/** Round 18's note words in the row: the update could not be installed. */
export const UpdatesNotInstalled: Story = {
  args: { page: "general", update: { phase: "failed", available: "1.1", error: "other" } },
};
/** Off: the app runs from a temporary place. (Not set up is what General shows with no host.) */
export const UpdatesNotInApplications: Story = {
  args: {
    page: "general",
    update: { phase: "off", reason: "not-in-applications", automatic: false },
  },
};
/** Off: this build has no update key. */
export const UpdatesNotSetUp: Story = {
  args: { page: "general", update: { phase: "off", reason: "not-set-up", automatic: false } },
};
/** A hostile version from the feed in the ready row: cleaned, cut and isolated. */
export const UpdatesHostileVersion: Story = {
  args: { page: "general", update: { phase: "ready", available: HOSTILE_VERSION } },
};
/** R11-4 w2: Browser, one browser in each state the page draws (the board's last save at 14:02). */
export const Browser: Story = { args: { page: "browser", browsers: "each" } };
/** A browser with a 64-character name holding a bell: cleaned, and cut with an ellipsis (narrowest). */
/** Each with its icon, drawn here; the last has none, as one that has left this Mac. */
export const BrowserIcons: Story = { args: { page: "browser", browsers: "each", icons: true } };
export const BrowserLongName: Story = {
  args: { page: "browser", browsers: "long-name" },
  tags: ["snap-width-640"],
};
/** A browser whose name is empty after cleaning: "Unnamed browser", its tile keeps "?". */
export const BrowserUnnamed: Story = { args: { page: "browser", browsers: "unnamed" } };
/** Brave turned on, its change on its way: the switch stays off, still, and says so. */
export const BrowserTurning: Story = {
  args: { page: "browser", browsers: "each", setBrowser: "hold", turn: "Brave" },
};
/** Brave turned on and refused: the switch stays off and the notice says why. */
export const BrowserRefused: Story = {
  args: { page: "browser", browsers: "each", setBrowser: "fail", turn: "Brave" },
};
/** R11-4 w6: the app runs from a temporary place; every switch is still. */
export const BrowserBlocked: Story = { args: { page: "browser", browsers: "each", blocked: true } };
/** No browser found on this Mac (not drawn): the list is absent and the lede stays. */
export const BrowserNone: Story = { args: { page: "browser", browsers: "none" } };
/** R13-3 A: no browser, in a narrow window (the panel's text wraps, the button stays whole). */
export const BrowserNoneNarrow: Story = {
  args: { page: "browser", browsers: "none" },
  tags: ["snap-width-640"],
};
/** R13-3 A: no browser while the app runs from a temporary place (the note stays above the panel). */
export const BrowserNoneBlocked: Story = {
  args: { page: "browser", browsers: "none", blocked: true },
};

/** R16-1: Capture with nothing watched and the iPhone never set up. */
export const CaptureEmpty: Story = { args: { page: "capture", capture: {}, clock: CAPTURE_NOW } };

/** A folder whose name is empty after cleaning: "Unnamed folder". */
export const CaptureUnnamed: Story = {
  args: { page: "capture", capture: { folders: "unnamed", phone: "set" }, clock: CAPTURE_NOW },
};
/** Two folders: one set to Move It to the Trash, the screenshot folder with its line (SHOW WILL). */
export const CaptureTwoFolders: Story = {
  args: { page: "capture", capture: { folders: "two", phone: "set" }, clock: CAPTURE_NOW },
};

/** A row's menu open on the long folder. */
export const CaptureRowMenu: Story = {
  args: {
    page: "capture",
    capture: { folders: "three", phone: "set" },
    clock: CAPTURE_NOW,
    press: ["More for Inbound from the team, spring campaign references"],
    until: "[role='menu']",
  },
};

/** "After adding" open on the screenshot folder. */
export const CaptureAfterMenu: Story = {
  args: {
    page: "capture",
    capture: { folders: "two", phone: "set" },
    clock: CAPTURE_NOW,
    press: ["Leave It"],
    until: "[role='menu']",
  },
};

/** The missing folder with Locate…, and a folder Squurl may not read (NOT DRAWN; SHOW WILL). */
export const CaptureMissingAndRefused: Story = {
  args: {
    page: "capture",
    capture: { folders: "missing-and-refused", phone: "set" },
    clock: CAPTURE_NOW,
  },
};

/** Sixteen folders: "Add Folder…" dimmed, its tip shown on focus (NOT DRAWN). */
export const CaptureSixteen: Story = {
  args: {
    page: "capture",
    capture: { folders: "sixteen", phone: "set" },
    clock: CAPTURE_NOW,
    press: ["focus:Add Folder…"],
    until: "[role='tooltip'], .sq-tooltip",
  },
};

/** Each refusal when adding, in the page's notice (the contract's sentence). */
export const CaptureRefusedHome: Story = {
  args: {
    page: "capture",
    capture: { folders: "two", phone: "set" },
    clock: CAPTURE_NOW,
    folder: "~",
    press: ["Add Folder…"],
    until: "[role='alert']",
  },
};
export const CaptureRefusedDisk: Story = {
  args: { ...CaptureRefusedHome.args, folder: "/" },
};
export const CaptureRefusedLibrary: Story = {
  args: { ...CaptureRefusedHome.args, folder: "~/Pictures/Squurl/Main.squurllibrary/originals" },
};

/** Stop Watching asks nothing; its toast offers Undo. */
export const CaptureStopped: Story = {
  args: {
    page: "capture",
    capture: { folders: "three", phone: "set" },
    clock: CAPTURE_NOW,
    press: ["More for Field trip", "Stop Watching"],
    until: ".sq-toast",
  },
};

/** The iPhone before set-up: the code and its three steps (SHOW WILL, dark). */
export const CaptureIphoneNew: Story = {
  args: { page: "capture", capture: { folders: "two" }, clock: CAPTURE_NOW },
};

/** Set up, waiting for a first save. */
export const CaptureIphoneWaiting: Story = {
  args: { page: "capture", capture: { folders: "two", phone: "waiting" }, clock: CAPTURE_NOW },
};

/** After set-up, the code folded: "Last arrived 2 minutes ago · 14 items" (SHOW WILL, dark). */
export const CaptureIphoneSet: Story = {
  args: { page: "capture", capture: { phone: "set" }, clock: CAPTURE_NOW },
};

/** iCloud Drive is off on this Mac. */
export const CaptureICloudOff: Story = {
  args: { page: "capture", capture: { folders: "two", iCloudDrive: "off" }, clock: CAPTURE_NOW },
};

/** The narrow window (720 wide): a long name ends in “…”, a long path loses its middle. */
export const CaptureNarrow: Story = {
  args: { page: "capture", capture: { folders: "three", phone: "set" }, clock: CAPTURE_NOW },
  tags: ["snap-width-720"],
};

// Tags (round 16, R16-2 A): the list, renaming, the refusals, delete with Undo, finding.
const TAGS_SETTLED = ".sq-tags-list, .sq-tags-none, .sq-capture-empty";

export const Tags: Story = { args: { page: "tags", tags: "many", until: TAGS_SETTLED } };

export const TagsHovered: Story = {
  args: {
    page: "tags",
    tags: "many",
    press: ["focus:Delete “blue”"],
    until: "[role='tooltip'], .sq-tooltip",
  },
};

export const TagsRenaming: Story = {
  args: { page: "tags", tags: "many", press: ["Rename “blue”"], until: ".sq-tags-field" },
};

export const TagsNameInUse: Story = {
  args: {
    page: "tags",
    tags: "many",
    press: ["Rename “blue”", "type:poster", "enter"],
    until: ".sq-tags-error",
  },
};

export const TagsEmptyName: Story = {
  args: {
    page: "tags",
    tags: "many",
    press: ["Rename “blue”", "type:", "enter"],
    until: ".sq-tags-error",
  },
};

export const TagsDeleted: Story = {
  args: { page: "tags", tags: "many", press: ["Delete “blue”"], until: ".sq-toast" },
};

export const TagsFinding: Story = {
  args: {
    page: "tags",
    tags: "find",
    press: ["focus:Find a tag", "type:ty"],
    until: ".sq-tags-list",
  },
};

export const TagsNoMatch: Story = {
  args: {
    page: "tags",
    tags: "find",
    press: ["focus:Find a tag", "type:tyq"],
    until: ".sq-tags-none",
  },
};

export const TagsNone: Story = { args: { page: "tags", until: TAGS_SETTLED } };

export const TagsOddNames: Story = {
  args: { page: "tags", tags: "odd", press: ["Name"], until: "[aria-pressed='true']:last-child" },
};

export const TagsNarrow: Story = {
  args: { page: "tags", tags: "many", until: TAGS_SETTLED },
  tags: ["snap-width-640"],
};

export const TagsRefused: Story = {
  args: {
    page: "tags",
    tags: "many",
    refuseDelete: true,
    press: ["Delete “blue”"],
    until: "[role='alert']",
  },
};
