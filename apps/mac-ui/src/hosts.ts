// The two hosts the interface can run in: the Mac app's real core through the bridge, or the
// sample library (the mock core in a worker). Only this app touches window.squurlBridge and its
// transport.

import type { ItemID } from "@squurl/api/types";
import {
  type Appearance,
  type BoardMovieOut,
  type BoardPDFOut,
  type BoardPictureOut,
  type CollectionFileAnswer,
  type CollectionFileOut,
  type HostAnyApp,
  type HostFiles,
  type HostIntake,
  type HostPreferences,
  type HostServices,
  type HostUpdates,
  type KeptPictureOut,
  type SettingsControls,
  storedAppearance,
  storedTextSize,
  type UpdateState,
  watchChanges,
} from "@squurl/app";
import {
  bridgeTransport,
  type CoreClient,
  createCoreClient,
  type SquurlBridge,
} from "@squurl/core-client";
import {
  macAppIcon,
  macMediaUrl,
  macPageUrl,
  macSmallPictures,
  openedMediaUrl,
  openedPageUrl,
} from "./media.ts";

export interface Boot {
  client: CoreClient;
  host: HostServices;
  /** The sample library's item count: the Inbox count is skipped when it is large. */
  items?: number;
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
  /** Only when there are any: the paths that are collections saved as one file. */
  collections?: string[];
  /** The same for folders. */
  folders?: string[];
  /** The same for those that are no picture, video or PDF. */
  unsupported?: string[];
}

/**
 * Files in by path (BRIDGE.md, "Files in"): the shell names the dropped, chosen or pasted files
 * and the interface adds them with `items.add` file inputs, so no file is read into JavaScript.
 */
export function macIntake(bridge: SquurlBridge): HostIntake {
  const ask = async (command: string): Promise<HostFiles> => {
    const { paths, release, source, links, missing, collections, folders, unsupported } =
      JSON.parse(await bridge.request(command, "{}")) as Paths;
    return {
      paths,
      ...(source ? { source } : {}),
      ...(links?.length ? { links } : {}),
      ...(typeof missing === "number" && missing > 0 ? { missing } : {}),
      ...(collections?.length ? { collections } : {}),
      ...(folders?.length ? { folders } : {}),
      ...(unsupported?.length ? { unsupported } : {}),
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
    chooseFolders: () => ask("shell.chooseFolders"),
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

/** A board's picture out of the app (BRIDGE.md, "A board's picture"). */
export function macBoardPicture(bridge: SquurlBridge): BoardPictureOut {
  const ask = async (command: string, payload: unknown): Promise<Record<string, unknown>> =>
    JSON.parse(await bridge.request(command, JSON.stringify(payload))) ?? {};
  return {
    ready: async (picture) => {
      await ask("shell.readyBoardPicture", picture);
    },
    save: async (picture) => (await ask("shell.saveBoardPicture", picture)).saved === true,
    copy: async (picture) => {
      await ask("shell.copyBoardPicture", picture);
    },
    dragOut: async (picture, grab) => {
      const { operation } = await ask("shell.dragBoardPicture", { picture, grab });
      return operation === "copy" ? "copy" : "none";
    },
  };
}

/** Everything as one picture out of the app (BRIDGE.md, "A picture the page drew"). */
export function macKeptPicture(bridge: SquurlBridge): KeptPictureOut {
  const ask = async (command: string, payload: unknown) =>
    JSON.parse(await bridge.request(command, JSON.stringify(payload))) ?? {};
  return {
    give: async (picture) => {
      await ask("shell.giveKeptPicture", picture && { jpeg: await base64Of(picture) });
    },
    save: async () => (await ask("shell.saveKeptPicture", {})).saved === true,
    copy: async () => {
      await ask("shell.copyKeptPicture", {});
    },
    share: async (at) => {
      await ask("shell.shareKeptPicture", at);
    },
    dragOut: async (grab) => {
      const { operation } = await ask("shell.dragKeptPicture", { grab });
      return operation === "copy" ? "copy" : "none";
    },
  };
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ""));
    reader.readAsDataURL(blob);
  });
}

/** A board's PDF out of the app (BRIDGE.md, "A board's PDF"). */
export function macBoardPDF(bridge: SquurlBridge): BoardPDFOut {
  const ask = async (command: string, payload: unknown) =>
    JSON.parse(await bridge.request(command, JSON.stringify(payload)));
  return {
    ready: (pdf) => ask("shell.readyBoardPDF", pdf),
    save: async (pdf) => (await ask("shell.saveBoardPDF", pdf))?.saved === true,
    stop: () => ask("shell.stopBoardPDF", {}),
    onDrawn: (listener) =>
      bridge.subscribe("shell.boardPDFDrawn", (payload) => listener(JSON.parse(payload))),
  };
}

/** A board's movie out of the app (BRIDGE.md, "A board's movie"). */
export function macBoardMovie(bridge: SquurlBridge): BoardMovieOut {
  const ask = async (command: string, payload: unknown) =>
    JSON.parse(await bridge.request(command, JSON.stringify(payload)));
  return {
    ready: (movie) => ask("shell.readyBoardMovie", movie),
    save: async (movie) => (await ask("shell.saveBoardMovie", movie))?.saved === true,
    stop: () => ask("shell.stopBoardMovie", {}),
    onDrawn: (listener) =>
      bridge.subscribe("shell.boardMovieDrawn", (payload) => listener(JSON.parse(payload))),
  };
}

/** A collection's file out of the app (BRIDGE.md, "A collection as one file"). */
export function macCollectionFile(bridge: SquurlBridge): CollectionFileOut {
  const ask = async (command: string, payload: unknown): Promise<CollectionFileAnswer> =>
    JSON.parse(await bridge.request(command, JSON.stringify(payload))) ?? { done: false };
  return {
    ready: async (file) => {
      await ask("shell.readyCollectionFile", file);
    },
    save: (file) => ask("shell.saveCollectionFile", file),
    share: (file, at) => ask("shell.shareCollectionFile", { file, ...at }),
    dragOut: (file, grab) => ask("shell.dragCollectionFile", { file, grab }),
  };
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
 * (BRIDGE.md): `{ "id": "itm_…" }`, with `"open": true` from the panel over another app. Anything
 * that is not an item id is ignored.
 */
export function macShowItem(bridge: SquurlBridge): NonNullable<HostServices["onShowItem"]> {
  return (listener) =>
    bridge.subscribe("shell.showItem", (payload) => {
      try {
        const { id, open } = JSON.parse(payload) as { id?: unknown; open?: unknown };
        if (typeof id === "string" && ITEM_ID.test(id)) listener(id as ItemID, open === true);
      } catch {
        // Not JSON: nothing to show.
      }
    });
}

/** The shortcut for Squurl from any app (BRIDGE.md, "Squurl from any app"). */
export function macAnyApp(bridge: SquurlBridge): HostAnyApp {
  const ask = (command: string, payload: unknown = {}) =>
    bridge.request(command, JSON.stringify(payload)).then(JSON.parse);
  return {
    state: () => ask("shell.anyAppShortcut"),
    choose: (shortcut) => ask("shell.setAnyAppShortcut", { shortcut }),
    pause: (on) => ask("shell.pauseAnyAppShortcut", { on }),
  };
}

const ITEM_ID = /^itm_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/**
 * The menu bar's page items (BRIDGE.md, "Main menu"): `shell.menuCommand` names the registry
 * command a chosen item runs (`{ "command": "rail.toggle" }`); anything else is ignored.
 * `shell.setMenuItems`, `shell.setWindowButtons`, `shell.hideWindowButtons` and
 * `shell.presentingBoard` are sent and forgotten: one the shell refuses changes nothing there.
 */
export function macMenuBar(
  bridge: SquurlBridge,
): Required<
  Pick<
    HostServices,
    "onMenuCommand" | "setMenuItems" | "setWindowButtons" | "hideWindowButtons" | "presentingBoard"
  >
> {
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
    hideWindowButtons: (hidden) => send("shell.hideWindowButtons", { hidden }),
    presentingBoard: (on) => send("shell.presentingBoard", { on }),
  };
}

/**
 * Opening an address, copying text and the app's appearance through the shell (BRIDGE.md, "Host
 * commands"): the Mac's own calls, not what the web view happens to allow. Each rejects when the
 * shell refused.
 */
export function macCommands(
  bridge: SquurlBridge,
): Required<
  Pick<HostServices, "openExternal" | "copyText" | "setAppearance" | "setTextSize" | "firstFrame">
> {
  const send = async (command: string, payload: unknown) => {
    await bridge.request(command, JSON.stringify(payload));
  };
  return {
    openExternal: (url) => send("shell.openExternal", { url }),
    copyText: (text) => send("shell.copyText", { text }),
    // The page sets no scheme: the web view's prefers-color-scheme follows the app's.
    setAppearance: (appearance) => send("shell.setAppearance", { appearance }),
    setTextSize: (percent) => send("shell.setTextSize", { percent }),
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

/** Gives the host what is stored of the app's looks before the first render; a refusal is not retried. */
export function applyStoredLooks(host: HostServices): void {
  try {
    host.setAppearance?.(storedAppearance(host.preferences)).catch(() => {});
    host.setTextSize?.(storedTextSize(host.preferences)).catch(() => {});
  } catch {
    // The bridge is gone: the app keeps the system's appearance and the size it has.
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
  const library = async (command: string) => {
    const answer = JSON.parse(await bridge.request(command, "{}")) as { path?: unknown };
    return typeof answer.path === "string" ? answer.path : null;
  };
  const call = (command: string, payload: unknown) =>
    bridge.request(command, JSON.stringify(payload)).catch(() => {});
  return {
    windowControls: true,
    licenses: macLicenses(bridge),
    mediaUrl: macMediaUrl,
    visitsPages: true,
    pageUrl: macPageUrl,
    smallPictures: macSmallPictures,
    appIcon: macAppIcon,
    opened: (id) => ({
      client: createCoreClient(bridgeTransport(bridge, id)),
      mediaUrl: openedMediaUrl,
      pageUrl: openedPageUrl,
    }),
    quickLook: (ids, index) =>
      void call("shell.quickLook", {
        items: ids.map((id) => ({ id, variant: "original" })),
        index,
      }),
    closeQuickLook: () => void call("shell.quickLook", { items: [] }),
    intake: macIntake(bridge),
    findsLike: true,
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
    boardPicture: macBoardPicture(bridge),
    keptPicture: macKeptPicture(bridge),
    boardPDF: macBoardPDF(bridge),
    boardMovie: macBoardMovie(bridge),
    collectionFile: macCollectionFile(bridge),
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
    keepInSight: async (ids) =>
      JSON.parse(await bridge.request("shell.keepInSight", JSON.stringify({ itemIds: ids }))),
    openFile: async (id) => {
      await bridge.request("shell.openFile", JSON.stringify({ itemId: id }));
    },
    defaultApp: async (id) => {
      const answer = JSON.parse(
        await bridge.request("shell.defaultApp", JSON.stringify({ itemId: id })),
      ) as { name?: unknown; opens?: unknown };
      if (answer.opens === false) return false;
      return typeof answer.name === "string" && answer.name !== "" ? answer.name : null;
    },
    isTooLarge: async (id) => {
      const answer = JSON.parse(
        await bridge.request("shell.defaultApp", JSON.stringify({ itemId: id })),
      ) as { tooLarge?: unknown };
      return answer.tooLarge === true;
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
    chooseLibrary: () => library("shell.chooseLibrary"),
    givenLibrary: () => library("shell.takeLibrary"),
    onLibraryGiven: (listener) => bridge.subscribe("shell.libraryGiven", listener),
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
    libraryCopies: async (chosen) => {
      const asked = JSON.stringify(chosen ? { chosen } : {});
      const answer = JSON.parse(await bridge.request("shell.libraryCopies", asked)) as {
        copies?: Awaited<ReturnType<NonNullable<HostServices["libraryCopies"]>>>;
      };
      return answer.copies ?? [];
    },
    openLibraryCopy: async (date, chosen) => {
      const asked = JSON.stringify(chosen ? { date, chosen } : { date });
      await bridge.request("shell.openLibraryCopy", asked);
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
    libraryMended: async () => {
      const answer = JSON.parse(await bridge.request("shell.libraryMended", "{}")) as {
        leftOut?: unknown;
      };
      return answer.leftOut === true;
    },
    libraryMendedTold: async (show) => {
      await bridge.request("shell.libraryMendedTold", JSON.stringify({ show }));
    },
    relaunch: async () => {
      await bridge.request("shell.relaunch", "{}");
    },
  };
}

/** What makes a sample library: a chunk of its own, for whoever opens one. */
const sampleCode = () => import("./samples.ts");

/**
 * The sample library. In the Mac app (`bridge` given) the menu's Settings… still reaches it and
 * the shell keeps the preferences; in a browser, the page's localStorage does.
 */
async function sampleBoot(
  bridge?: SquurlBridge,
  preferences?: HostPreferences,
  facts: Pick<HostServices, "macOS"> = {},
): Promise<Boot> {
  const { samples, browserPreferences } = await sampleCode();
  const params = new URLSearchParams(location.search);
  const items = Number(params.get("items") ?? "") || 200;
  const latency = Number(params.get("latency") ?? "") || 0;
  // The Mac app's samples are the product's own; a browser's are generated, `?items=` of them.
  const { client, host } = samples(bridge ? undefined : { items, latency });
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
  };
}

/** What `shell.info` says at boot; nothing when the shell does not answer. */
async function shellInfo(
  bridge: SquurlBridge,
): Promise<{ sampleLibrary?: unknown; macOS?: unknown; anyApp?: unknown }> {
  try {
    return JSON.parse(await bridge.request("shell.info", "{}")) as {
      sampleLibrary?: unknown;
      macOS?: unknown;
      anyApp?: unknown;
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
  applyStoredLooks(booted.host);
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
  const { client, leave } = watchChanges(createCoreClient(bridgeTransport(bridge)));
  window.squurlLeave = leave;
  return {
    client,
    host: {
      ...macHost(bridge),
      preferences,
      ...facts,
      ...(info.anyApp === true ? { anyApp: macAnyApp(bridge) } : {}),
      sampleLibrary: async () => (await sampleCode()).sampleSession(),
    },
  };
}
