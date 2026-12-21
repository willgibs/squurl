// The two hosts the interface can run in: the Mac app's real core through the bridge, or the
// sample library (the mock core in a worker). Only this app touches transports and
// window.squurlBridge.

import type { Event, ItemID, RequestEnvelope, ResponseEnvelope } from "@squurl/api/types";
import {
  type Appearance,
  type CardSize,
  type HostFiles,
  type HostIntake,
  type HostPreferences,
  type HostServices,
  type HostUpdates,
  type MediaUse,
  type SampleSession,
  type SettingsControls,
  storedAppearance,
  type UpdateState,
} from "@squurl/app";
import { browserPreferences, sampleHost } from "@squurl/app/sample";
import {
  bridgeTransport,
  type CoreClient,
  createCoreClient,
  type SquurlBridge,
  type Transport,
} from "@squurl/core-client";
import { macMediaUrl } from "./media.ts";
import type { FromWorker, ToWorker } from "./mock-worker.ts";

export interface Boot {
  client: CoreClient;
  host: HostServices;
  /** The sample library's item count: the Inbox count is skipped when it is large. */
  items?: number;
  /** Adds a note as another client (sample library only); for tests and demos. */
  agentAdd?(text: string): void;
}

interface Paths {
  paths: string[];
  /** A pasted image the shell wrote to a temporary file; released once it is added. */
  release: string | null;
  /** `shell.takeDrop` only: the address beside a dropped picture, and the addresses alone. */
  source?: { url: string; title?: string } | null;
  links?: { url: string; title?: string }[];
  /** `shell.takeDrop` only, above zero only: the promised files that never arrived. */
  missing?: number;
}

/**
 * Files in by path (BRIDGE.md, "Files in"): the shell names the dropped, chosen or pasted files
 * and the interface adds them with `items.add` file inputs, so no file is read into JavaScript.
 */
export function macIntake(bridge: SquurlBridge): HostIntake {
  const ask = async (command: string): Promise<HostFiles> => {
    const { paths, release, source, links, missing } = JSON.parse(
      await bridge.request(command, "{}"),
    ) as Paths;
    return {
      paths,
      ...(source ? { source } : {}),
      ...(links?.length ? { links } : {}),
      ...(typeof missing === "number" && missing > 0 ? { missing } : {}),
      done: () => {
        if (release) {
          void bridge.request("shell.releasePasted", JSON.stringify({ release })).catch(() => {});
        }
      },
    };
  };
  return {
    drop: () => ask("shell.takeDrop"),
    paste: () => ask("shell.pasteFiles"),
    choose: () => ask("shell.chooseFiles"),
    opened: () => ask("shell.takeOpened"),
    onOpened: (listener) => bridge.subscribe("shell.filesOpened", listener),
  };
}

/**
 * The app menu's Settings… (Cmd+,) through the shell's `shell.settings` event (BRIDGE.md). The
 * page's own Cmd+, takes the key first, so this runs only for the menu item itself (chosen with
 * the mouse, or with the key while the page did not have it). It opens Settings and never
 * closes it, as Settings… does in any Mac app; the controls ignore it while consent is asked.
 */
export function macSettings(bridge: SquurlBridge): (controls: SettingsControls) => () => void {
  return (controls) =>
    bridge.subscribe("shell.settings", (payload) => {
      // "Check for Updates…" sends `{ page: "general" }`, About Squurl `{ page: "about" }`,
      // Help › What's New `{ page: "whats-new" }`; Settings… sends nothing.
      let page: unknown;
      try {
        page = (JSON.parse(payload) as { page?: unknown } | null)?.page;
      } catch {
        page = undefined;
      }
      if (page === "general" || page === "about") controls.open(page);
      else if (page === "whats-new") {
        if (controls.openWhatsNew) controls.openWhatsNew();
        else controls.open("about");
      } else controls.open();
    });
}

const PHASES = new Set(["off", "idle", "checking", "downloading", "ready", "installing", "failed"]);
const REASONS = new Set([null, "not-set-up", "not-in-applications"]);
const ERRORS = new Set([null, "offline", "bad-signature", "other"]);
const text = (v: unknown): v is string => typeof v === "string";
const textOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";

/** The update state from the shell's JSON (BRIDGE.md, "Updates"), or null when it is not one. */
export function readUpdateState(json: string): UpdateState | null {
  let s: Record<string, unknown>;
  try {
    s = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!s || typeof s !== "object") return null;
  const ok =
    PHASES.has(s.phase as string) &&
    REASONS.has(s.reason as string | null) &&
    ERRORS.has(s.error as string | null) &&
    typeof s.automatic === "boolean" &&
    typeof s.noteDismissed === "boolean" &&
    text(s.current) &&
    textOrNull(s.available) &&
    textOrNull(s.lastChecked) &&
    textOrNull(s.updatedFrom);
  if (!ok) return null;
  const { phase, reason, automatic, current, available, lastChecked, error } = s;
  const { noteDismissed, updatedFrom } = s;
  return {
    phase,
    reason,
    automatic,
    current,
    available,
    lastChecked,
    error,
    noteDismissed,
    updatedFrom,
  } as UpdateState;
}

/**
 * Squurl's own updates through the shell (BRIDGE.md, "Updates"): its six commands and the
 * `shell.updateChanged` event. A state that cannot be read is not passed on.
 */
export function macUpdates(bridge: SquurlBridge): HostUpdates {
  const send = async (command: string, payload: unknown = {}) => {
    await bridge.request(command, JSON.stringify(payload));
  };
  return {
    state: async () => {
      const state = readUpdateState(await bridge.request("shell.updateState", "{}"));
      if (!state) throw new Error("the update state could not be read");
      return state;
    },
    onChange: (listener) =>
      bridge.subscribe("shell.updateChanged", (payload) => {
        const state = readUpdateState(payload);
        if (state) listener(state);
      }),
    check: () => send("shell.checkForUpdates"),
    setAutomatic: (on) => send("shell.setAutomaticUpdateChecks", { on }),
    restart: () => send("shell.restartToUpdate"),
    dismissNote: (version) => send("shell.dismissUpdateNote", { version }),
    acknowledgeUpdated: () => send("shell.acknowledgeUpdated"),
  };
}

/**
 * Show in Squurl from the browser extension, through the shell's `shell.showItem` event
 * (BRIDGE.md): `{ "id": "itm_…" }`. Anything that is not an item id is ignored.
 */
export function macShowItem(bridge: SquurlBridge): NonNullable<HostServices["onShowItem"]> {
  return (listener) =>
    bridge.subscribe("shell.showItem", (payload) => {
      try {
        const { id } = JSON.parse(payload) as { id?: unknown };
        if (typeof id === "string" && ITEM_ID.test(id)) listener(id as ItemID);
      } catch {
        // Not JSON: nothing to show.
      }
    });
}

const ITEM_ID = /^itm_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/**
 * The menu bar's page items (BRIDGE.md, "Main menu"): `shell.menuCommand` names the registry
 * command a chosen item runs (`{ "command": "rail.toggle" }`); anything else is ignored.
 * `shell.setMenuItems` and `shell.setWindowButtons` are sent and forgotten: one the shell refuses
 * changes nothing there.
 */
export function macMenuBar(
  bridge: SquurlBridge,
): Required<Pick<HostServices, "onMenuCommand" | "setMenuItems" | "setWindowButtons">> {
  const send = (command: string, payload: unknown) => {
    try {
      bridge.request(command, JSON.stringify(payload)).catch(() => {});
    } catch {
      // The bridge is gone: nothing to tell.
    }
  };
  return {
    onMenuCommand: (listener) =>
      bridge.subscribe("shell.menuCommand", (payload) => {
        try {
          const { command } = JSON.parse(payload) as { command?: unknown };
          if (typeof command === "string" && command !== "") listener(command);
        } catch {
          // Not JSON: nothing to run.
        }
      }),
    setMenuItems: (items, editing = false) =>
      send("shell.setMenuItems", {
        items: items.map(({ command, title, enabled, checked }) => ({
          command,
          title,
          enabled,
          checked: checked === true,
        })),
        editing,
      }),
    setWindowButtons: (centerY) => send("shell.setWindowButtons", { centerY }),
  };
}

/**
 * Opening an address, copying text and the app's appearance through the shell (BRIDGE.md, "Host
 * commands"): the Mac's own calls, not what the web view happens to allow. Each rejects when the
 * shell refused.
 */
export function macCommands(
  bridge: SquurlBridge,
): Required<Pick<HostServices, "openExternal" | "copyText" | "setAppearance" | "firstFrame">> {
  const send = async (command: string, payload: unknown) => {
    await bridge.request(command, JSON.stringify(payload));
  };
  return {
    openExternal: (url) => send("shell.openExternal", { url }),
    copyText: (text) => send("shell.copyText", { text }),
    // The page sets no scheme: the web view's prefers-color-scheme follows the app's.
    setAppearance: (appearance) => send("shell.setAppearance", { appearance }),
    // The window appears once the page has drawn (the shell's `WindowReveal`).
    firstFrame: (screen) => void send("shell.firstFrame", { screen }).catch(() => {}),
  };
}

/** In a browser, the page's own scheme: `data-scheme` on the root, none for "system". */
export function browserAppearance(
  root: HTMLElement = document.documentElement,
): (appearance: Appearance) => Promise<void> {
  return async (appearance) => {
    if (appearance === "system") delete root.dataset.scheme;
    else root.dataset.scheme = appearance;
  };
}

/** Gives the host the stored appearance before the first render; a refusal is not retried. */
export function applyStoredAppearance(host: HostServices): void {
  try {
    host.setAppearance?.(storedAppearance(host.preferences)).catch(() => {});
  } catch {
    // The bridge is gone: the app keeps the system's appearance.
  }
}

/**
 * The preferences the shell keeps in `preferences.json` (BRIDGE.md, "Preferences"), read once
 * before the first render. None when the shell has none to give or refuses.
 */
export async function loadPreferences(bridge: SquurlBridge): Promise<Record<string, string>> {
  try {
    const { values } = JSON.parse(await bridge.request("shell.loadPreferences", "{}")) as {
      values?: unknown;
    };
    return values && typeof values === "object" ? (values as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Each change goes to the shell; one it refuses is simply not remembered. */
export function macPreferences(
  bridge: SquurlBridge,
  initial: Readonly<Record<string, string>>,
): HostPreferences {
  return {
    initial,
    set: (key, value) => {
      try {
        bridge.request("shell.setPreference", JSON.stringify({ key, value })).catch(() => {});
      } catch {
        // The bridge is gone: the choice lasts for the run.
      }
    },
  };
}

/**
 * Media, Quick Look, file intake, the Settings menu item, opening addresses, copying and "Show in
 * Finder" (an original, the library folder, the app) through the shell (BRIDGE.md).
 */
/**
 * What Squurl is built from, through the shell's `shell.licenses` (the app's own notices file):
 * the packages, each with its four text fields; anything else the shell answers is a refusal.
 */
export function macLicenses(bridge: SquurlBridge): NonNullable<HostServices["licenses"]> {
  return async () => {
    const answer = JSON.parse(await bridge.request("shell.licenses", "{}")) as {
      packages?: unknown;
    };
    if (!Array.isArray(answer.packages)) throw new Error("the licenses are not a list");
    return answer.packages.map((p: Record<string, unknown>) => {
      const { name, version, license, text } = p;
      if (
        typeof name !== "string" ||
        typeof version !== "string" ||
        typeof license !== "string" ||
        typeof text !== "string"
      ) {
        throw new Error("a license is not text");
      }
      return { name, version, license, text };
    });
  };
}

export function macHost(bridge: SquurlBridge): HostServices {
  const call = (command: string, payload: unknown) =>
    bridge.request(command, JSON.stringify(payload)).catch(() => {});
  return {
    windowControls: true,
    licenses: macLicenses(bridge),
    mediaUrl: macMediaUrl,
    quickLook: (ids, index) =>
      void call("shell.quickLook", {
        items: ids.map((id) => ({ id, variant: "original" })),
        index,
      }),
    closeQuickLook: () => void call("shell.quickLook", { items: [] }),
    intake: macIntake(bridge),
    dragOut: async ({ items, links, notes, grab, pressed }) => {
      const answer = JSON.parse(
        await bridge.request(
          "shell.beginFileDrag",
          JSON.stringify({
            items: items.map((it) => ({ ...it, variant: "original" })),
            links,
            notes,
            grab,
            pressed,
          }),
        ),
      ) as { operation?: string };
      return answer.operation === "copy" ? "copy" : "none";
    },
    connectSettings: macSettings(bridge),
    onShowItem: macShowItem(bridge),
    ...macMenuBar(bridge),
    updates: macUpdates(bridge),
    ...macCommands(bridge),
    reveal: async (id) => {
      await bridge.request("shell.reveal", JSON.stringify({ itemId: id }));
    },
    revealItems: async (ids) => {
      await bridge.request("shell.reveal", JSON.stringify({ itemIds: ids }));
    },
    copyPicture: async (ids) => {
      await bridge.request("shell.copyPicture", JSON.stringify({ itemIds: ids }));
    },
    openFile: async (id) => {
      await bridge.request("shell.openFile", JSON.stringify({ itemId: id }));
    },
    defaultApp: async (id) => {
      const answer = JSON.parse(
        await bridge.request("shell.defaultApp", JSON.stringify({ itemId: id })),
      ) as { name?: unknown };
      return typeof answer.name === "string" && answer.name !== "" ? answer.name : null;
    },
    share: async ({ items, urls, text }, { x, y }) => {
      await bridge.request(
        "shell.share",
        JSON.stringify({
          items: items?.map((id) => ({ id, variant: "original" })),
          urls,
          text,
          x,
          y,
        }),
      );
    },
    revealLibrary: async () => {
      await bridge.request("shell.revealLibrary", "{}");
    },
    revealApp: async () => {
      await bridge.request("shell.revealApp", "{}");
    },
    chooseFolder: async () => {
      const answer = JSON.parse(await bridge.request("shell.chooseFolder", "{}")) as {
        path?: unknown;
      };
      return typeof answer.path === "string" ? answer.path : null;
    },
    sampleColor: async () => {
      const answer = JSON.parse(await bridge.request("shell.sampleColor", "{}")) as {
        cancelled?: unknown;
        hex?: unknown;
      };
      const hex = typeof answer.hex === "string" ? /^#([0-9a-f]{6})$/i.exec(answer.hex) : null;
      return answer.cancelled === true || !hex ? null : Number.parseInt(hex[1] as string, 16);
    },
    revealFolder: async (id) => {
      await bridge.request("shell.revealFolder", JSON.stringify({ id }));
    },
    libraryCopies: async () => {
      const answer = JSON.parse(await bridge.request("shell.libraryCopies", "{}")) as {
        copies?: Awaited<ReturnType<NonNullable<HostServices["libraryCopies"]>>>;
      };
      return answer.copies ?? [];
    },
    openLibraryCopy: async (date) => {
      await bridge.request("shell.openLibraryCopy", JSON.stringify({ date }));
    },
    libraryFailure: async () => {
      type Failure = NonNullable<Awaited<ReturnType<NonNullable<HostServices["libraryFailure"]>>>>;
      const answer = JSON.parse(
        await bridge.request("shell.libraryFailure", "{}"),
      ) as Partial<Failure>;
      if (typeof answer.reason !== "string") return undefined;
      return typeof answer.folder === "string"
        ? { reason: answer.reason, folder: answer.folder }
        : { reason: answer.reason };
    },
    relaunch: async () => {
      await bridge.request("shell.relaunch", "{}");
    },
  };
}

function workerTransport(
  worker: Worker,
  refuseAtStart = false,
  onPictures?: (pictures: [string, string][]) => void,
): Transport {
  const pending = new Map<string, (res: ResponseEnvelope) => void>();
  const refused = new Map<string, (error: Error) => void>();
  const handlers = new Set<(event: Event) => void>();
  // A run-time sample core that fails to load answers nothing: until it has answered once, what
  // waits and what follows is refused, so the window can say it could not open (the error has no
  // words of its own: the window says them). Under `--sample-library` the worker is as built.
  let answered = false;
  let failed: Error | null = null;
  if (refuseAtStart) {
    worker.onerror = () => {
      if (answered) return;
      failed = new Error();
      for (const reject of refused.values()) reject(failed);
      pending.clear();
      refused.clear();
    };
  }
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const parsed = JSON.parse(e.data.json);
    if (e.data.type === "event") {
      for (const h of handlers) h(parsed as Event);
      return;
    }
    if (e.data.type === "pictures") {
      onPictures?.(parsed as [string, string][]);
      return;
    }
    const res = parsed as ResponseEnvelope;
    const id = res.id ?? "";
    answered = true;
    pending.get(id)?.(res);
    pending.delete(id);
    refused.delete(id);
  };
  return {
    send: (request: RequestEnvelope) =>
      new Promise((resolve, reject) => {
        if (failed) return reject(failed);
        pending.set(request.id, resolve);
        refused.set(request.id, reject);
        worker.postMessage({ type: "req", json: JSON.stringify(request) } satisfies ToWorker);
      }),
    subscribe: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
}

/**
 * A museum work's picture for a use, bundled from the site's files: the grid file (480 px wide)
 * for a card at Small and Medium, the full one (1,400 px) for a card at Large, which is 380
 * points and so 760 pixels on Retina, and for the focused view.
 */
export function museumPicture(file: string, use: MediaUse, size?: CardSize): string {
  const full = use !== "card" || size === "large";
  return `./samples/${full ? "full" : "grid"}/${file}.webp`;
}

/**
 * A fresh sample core in its own worker. `museum`: the site's public-domain works with their
 * bundled pictures; otherwise `items` generated ones with the bundled generated art.
 */
function sampleCore(items: number, latency: number, refuseAtStart = false, museum = false) {
  const worker = new Worker(new URL("./mock-worker.ts", import.meta.url), { type: "module" });
  worker.postMessage({ type: "init", items, latency, museum } satisfies ToWorker);
  // Filled by the worker's first message, before it answers anything.
  const pictures = new Map<string, string>();
  const transport = workerTransport(worker, refuseAtStart, (pairs) => {
    for (const [source, file] of pairs) pictures.set(source, file);
  });
  const { client, host } = sampleHost(createCoreClient(transport), { noArt: museum });
  if (!museum) return { worker, client, host };
  // A save added in this session shows its own bytes first, even from a museum's page.
  const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
    const own = host.mediaUrl(item, use, size);
    const file = item.sourceUrl === undefined ? undefined : pictures.get(item.sourceUrl);
    return own ?? (file === undefined ? undefined : museumPicture(file, use, size));
  };
  return { worker, client, host: { ...host, mediaUrl } };
}

/**
 * The sample library opened at run time beside the person's own (the Mac app with the real
 * core): a fresh core each time; `close()` ends its worker, so nothing of it is kept.
 */
export function sampleSession(): SampleSession {
  const { worker, client, host } = sampleCore(0, 0, true, true);
  return { client, mediaUrl: host.mediaUrl, close: () => worker.terminate() };
}

/**
 * The sample library. In the Mac app (`bridge` given) the menu's Settings… still reaches it and
 * the shell keeps the preferences; in a browser, the page's localStorage does.
 */
function sampleBoot(
  bridge?: SquurlBridge,
  preferences?: HostPreferences,
  facts: Pick<HostServices, "macOS"> = {},
): Boot {
  const params = new URLSearchParams(location.search);
  const items = Number(params.get("items") ?? "") || 200;
  const latency = Number(params.get("latency") ?? "") || 0;
  // The Mac app's samples are the museum works; a browser's are generated, `?items=` of them.
  const { worker, client, host } = sampleCore(items, latency, false, bridge !== undefined);
  return {
    client,
    host: bridge
      ? {
          ...host,
          windowControls: true,
          connectSettings: macSettings(bridge),
          ...macMenuBar(bridge),
          licenses: macLicenses(bridge),
          ...facts,
          ...macCommands(bridge),
          ...(preferences ? { preferences } : {}),
        }
      : {
          ...host,
          windowControls: false,
          preferences: browserPreferences(),
          setAppearance: browserAppearance(),
        },
    items,
    agentAdd: (text) => worker.postMessage({ type: "agent-add", text } satisfies ToWorker),
  };
}

/** What `shell.info` says at boot; nothing when the shell does not answer. */
async function shellInfo(
  bridge: SquurlBridge,
): Promise<{ sampleLibrary?: unknown; macOS?: unknown }> {
  try {
    return JSON.parse(await bridge.request("shell.info", "{}")) as {
      sampleLibrary?: unknown;
      macOS?: unknown;
    };
  } catch {
    return {};
  }
}

/** True only when the app was started with the explicit sample switch (`--sample-library`). */
export async function sampleRequested(bridge: SquurlBridge): Promise<boolean> {
  return (await shellInfo(bridge)).sampleLibrary === true;
}

/**
 * In the Mac app, the real core through the bridge; the sample library only when the app was
 * started with the sample switch. A core that fails is never replaced by sample data: its
 * errors reach the interface, which shows its error state. In a browser, the sample library.
 */
export async function boot(): Promise<Boot> {
  const booted = await bootHost();
  applyStoredAppearance(booted.host);
  return booted;
}

async function bootHost(): Promise<Boot> {
  const bridge = window.squurlBridge;
  if (!bridge) return sampleBoot();
  // The stored preferences are read beside the switch, so the first render already shows them.
  const [info, stored] = await Promise.all([shellInfo(bridge), loadPreferences(bridge)]);
  const sample = info.sampleLibrary === true;
  const preferences = macPreferences(bridge, stored);
  // The host's facts: the macOS version, when the shell says it.
  const facts = typeof info.macOS === "string" && info.macOS ? { macOS: info.macOS } : {};
  if (sample) return sampleBoot(bridge, preferences, facts);
  const client = createCoreClient(bridgeTransport(bridge));
  return {
    client,
    host: { ...macHost(bridge), preferences, ...facts, sampleLibrary: sampleSession },
  };
}
