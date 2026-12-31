// The two hosts the interface can run in: the Mac app's real core through the bridge, or the
// sample library (the mock core in a worker). Only this app touches window.squurlBridge and its
// transport.

import type { ItemID } from "@squurl/api/types";
import {
  type AnyAppState,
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
  type LiftedOut,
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
  macLiftedUrl,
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

interface Picked {
  path?: string | null;
}
interface Dragged {
  operation?: string;
}
interface Saved {
  saved?: boolean;
}
type BoardFileSize = Awaited<ReturnType<BoardPDFOut["ready"]>>;
/** What one of the host's own functions gives the interface. */
type Given<K extends keyof HostServices> =
  NonNullable<HostServices[K]> extends (...args: never[]) => Promise<infer A> ? A : never;

/** What the shell's commands answer (BRIDGE.md, "Host commands"). */
interface Answers {
  "shell.anyAppShortcut": AnyAppState;
  "shell.beginFileDrag": Dragged;
  "shell.chooseFiles": Paths;
  "shell.chooseFolder": Picked;
  "shell.chooseFolders": Paths;
  "shell.chooseLibrary": Picked;
  "shell.defaultApp": { name?: string | null; opens?: boolean; tooLarge?: boolean };
  "shell.dragBoardPicture": Dragged | null;
  "shell.dragCollectionFile": CollectionFileAnswer | null;
  "shell.dragKeptPicture": Dragged | null;
  "shell.dragLifted": Dragged | null;
  "shell.info": { sampleLibrary?: boolean; macOS?: string; anyApp?: boolean };
  "shell.keepInSight": Given<"keepInSight">;
  "shell.libraryCopies": { copies?: Given<"libraryCopies"> };
  "shell.libraryFailure": NonNullable<Given<"libraryFailure">> | { reason?: undefined };
  "shell.libraryMended": { leftOut?: boolean };
  "shell.licenses": { packages: Given<"licenses"> };
  "shell.loadPreferences": { values?: Record<string, string> };
  "shell.pasteFiles": Paths;
  "shell.readyBoardMovie": BoardFileSize;
  "shell.readyBoardPDF": BoardFileSize;
  "shell.sampleColor": { cancelled?: boolean; hex?: string };
  "shell.saveBoardMovie": Saved | null;
  "shell.saveBoardPDF": Saved | null;
  "shell.saveBoardPicture": Saved | null;
  "shell.saveCollectionFile": CollectionFileAnswer | null;
  "shell.saveKeptPicture": Saved | null;
  "shell.setAnyAppShortcut": AnyAppState;
  "shell.shareCollectionFile": CollectionFileAnswer | null;
  "shell.takeDrop": Paths;
  "shell.takeLibrary": Picked;
  "shell.takeOpened": Paths;
  "shell.updateState": UpdateState;
}

/** The commands that answer nothing. */
type Order = `shell.${
  | "acknowledgeUpdated"
  | "checkForUpdates"
  | "copyBoardPicture"
  | "copyKeptPicture"
  | "copyLifted"
  | "copyPicture"
  | "copyText"
  | "dismissUpdateNote"
  | "firstFrame"
  | "giveKeptPicture"
  | "hideWindowButtons"
  | "libraryMendedTold"
  | "openExternal"
  | "openFile"
  | "openLibraryCopy"
  | "pauseAnyAppShortcut"
  | "presentingBoard"
  | "quickLook"
  | "readyBoardPicture"
  | "readyCollectionFile"
  | "readyLifted"
  | "relaunch"
  | "releasePasted"
  | "restartToUpdate"
  | "reveal"
  | "revealApp"
  | "revealFolder"
  | "revealLibrary"
  | "setAppearance"
  | "setAutomaticUpdateChecks"
  | "setMenuItems"
  | "setPreference"
  | "setTextSize"
  | "setWindowButtons"
  | "share"
  | "shareKeptPicture"
  | "stopBoardMovie"
  | "stopBoardPDF"}`;

/** The app's shell: the page and it are one app, so an answer is taken as it is. */
function shellOf(bridge: SquurlBridge) {
  /** Rejects when the shell refuses. */
  const ask = async <C extends keyof Answers>(
    command: C,
    payload: unknown = {},
  ): Promise<Answers[C]> => JSON.parse(await bridge.request(command, JSON.stringify(payload)));
  /** The same, of a command that answers nothing. */
  const tell = async (command: Order, payload: unknown = {}): Promise<void> => {
    await bridge.request(command, JSON.stringify(payload));
  };
  /** Sent and forgotten: one the shell refuses, or a bridge that is gone, changes nothing here. */
  const mention = (command: Order, payload?: unknown): void => {
    tell(command, payload).catch(() => {});
  };
  return { ask, tell, mention };
}

/**
 * Files in by path (BRIDGE.md, "Files in"): the shell names the dropped, chosen or pasted files
 * and the interface adds them with `items.add` file inputs, so no file is read into JavaScript.
 */
export function macIntake(bridge: SquurlBridge): HostIntake {
  const { ask, mention } = shellOf(bridge);
  const files = async (asked: Promise<Paths>): Promise<HostFiles> => {
    const { paths, release, source, links, missing, collections, folders, unsupported } =
      await asked;
    return {
      paths,
      ...(source ? { source } : {}),
      ...(links?.length ? { links } : {}),
      ...(missing ? { missing } : {}),
      ...(collections?.length ? { collections } : {}),
      ...(folders?.length ? { folders } : {}),
      ...(unsupported?.length ? { unsupported } : {}),
      done: () => {
        if (release) mention("shell.releasePasted", { release });
      },
    };
  };
  return {
    drop: () => files(ask("shell.takeDrop")),
    paste: () => files(ask("shell.pasteFiles")),
    choose: () => files(ask("shell.chooseFiles")),
    chooseFolders: () => files(ask("shell.chooseFolders")),
    opened: () => files(ask("shell.takeOpened")),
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

/** A board's picture out of the app (BRIDGE.md, "A board's picture"). */
export function macBoardPicture(bridge: SquurlBridge): BoardPictureOut {
  const { ask, tell } = shellOf(bridge);
  return {
    ready: (picture) => tell("shell.readyBoardPicture", picture),
    save: async (picture) => (await ask("shell.saveBoardPicture", picture))?.saved === true,
    copy: (picture) => tell("shell.copyBoardPicture", picture),
    dragOut: async (picture, grab) =>
      operationOf(await ask("shell.dragBoardPicture", { picture, grab })),
  };
}

/** What is lifted out of a picture, out of the app (BRIDGE.md, "What is lifted out of a picture"). */
export function macLifted(bridge: SquurlBridge): LiftedOut {
  const { ask, tell } = shellOf(bridge);
  return {
    ready: (lifted) => tell("shell.readyLifted", lifted),
    copy: (lifted) => tell("shell.copyLifted", lifted),
    dragOut: async (lifted, grab) => operationOf(await ask("shell.dragLifted", { lifted, grab })),
  };
}

const operationOf = (dragged: Dragged | null) => (dragged?.operation === "copy" ? "copy" : "none");

/** Everything as one picture out of the app (BRIDGE.md, "A picture the page drew"). */
export function macKeptPicture(bridge: SquurlBridge): KeptPictureOut {
  const { ask, tell } = shellOf(bridge);
  return {
    give: async (picture) =>
      tell("shell.giveKeptPicture", picture && { jpeg: await base64Of(picture) }),
    save: async () => (await ask("shell.saveKeptPicture"))?.saved === true,
    copy: () => tell("shell.copyKeptPicture"),
    share: (at) => tell("shell.shareKeptPicture", at),
    dragOut: async (grab) => operationOf(await ask("shell.dragKeptPicture", { grab })),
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
  const { ask, tell } = shellOf(bridge);
  return {
    ready: (pdf) => ask("shell.readyBoardPDF", pdf),
    save: async (pdf) => (await ask("shell.saveBoardPDF", pdf))?.saved === true,
    stop: () => tell("shell.stopBoardPDF"),
    onDrawn: (listener) =>
      bridge.subscribe("shell.boardPDFDrawn", (payload) => listener(JSON.parse(payload))),
  };
}

/** A board's movie out of the app (BRIDGE.md, "A board's movie"). */
export function macBoardMovie(bridge: SquurlBridge): BoardMovieOut {
  const { ask, tell } = shellOf(bridge);
  return {
    ready: (movie) => ask("shell.readyBoardMovie", movie),
    save: async (movie) => (await ask("shell.saveBoardMovie", movie))?.saved === true,
    stop: () => tell("shell.stopBoardMovie"),
    onDrawn: (listener) =>
      bridge.subscribe("shell.boardMovieDrawn", (payload) => listener(JSON.parse(payload))),
  };
}

/** A collection's file out of the app (BRIDGE.md, "A collection as one file"). */
export function macCollectionFile(bridge: SquurlBridge): CollectionFileOut {
  const { ask, tell } = shellOf(bridge);
  const answered = async (asked: Promise<CollectionFileAnswer | null>) =>
    (await asked) ?? { done: false };
  return {
    ready: (file) => tell("shell.readyCollectionFile", file),
    save: (file) => answered(ask("shell.saveCollectionFile", file)),
    share: (file, at) => answered(ask("shell.shareCollectionFile", { file, ...at })),
    dragOut: (file, grab) => answered(ask("shell.dragCollectionFile", { file, grab })),
  };
}

/**
 * Squurl's own updates through the shell (BRIDGE.md, "Updates"): its six commands and the
 * `shell.updateChanged` event.
 */
export function macUpdates(bridge: SquurlBridge): HostUpdates {
  const { ask, tell } = shellOf(bridge);
  return {
    state: () => ask("shell.updateState"),
    onChange: (listener) =>
      bridge.subscribe("shell.updateChanged", (payload) => listener(JSON.parse(payload))),
    check: () => tell("shell.checkForUpdates"),
    setAutomatic: (on) => tell("shell.setAutomaticUpdateChecks", { on }),
    restart: () => tell("shell.restartToUpdate"),
    dismissNote: (version) => tell("shell.dismissUpdateNote", { version }),
    acknowledgeUpdated: () => tell("shell.acknowledgeUpdated"),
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
  const { ask, tell } = shellOf(bridge);
  return {
    state: () => ask("shell.anyAppShortcut"),
    choose: (shortcut) => ask("shell.setAnyAppShortcut", { shortcut }),
    pause: (on) => tell("shell.pauseAnyAppShortcut", { on }),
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
  const { mention } = shellOf(bridge);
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
      mention("shell.setMenuItems", {
        items: items.map(({ command, title, enabled, checked }) => ({
          command,
          title,
          enabled,
          checked: checked === true,
        })),
        editing,
      }),
    setWindowButtons: (centerY) => mention("shell.setWindowButtons", { centerY }),
    hideWindowButtons: (hidden) => mention("shell.hideWindowButtons", { hidden }),
    presentingBoard: (on) => mention("shell.presentingBoard", { on }),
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
  const { tell, mention } = shellOf(bridge);
  return {
    openExternal: (url) => tell("shell.openExternal", { url }),
    copyText: (text) => tell("shell.copyText", { text }),
    // The page sets no scheme: the web view's prefers-color-scheme follows the app's.
    setAppearance: (appearance) => tell("shell.setAppearance", { appearance }),
    setTextSize: (percent) => tell("shell.setTextSize", { percent }),
    // The window appears once the page has drawn (the shell's `WindowReveal`).
    firstFrame: (screen) => mention("shell.firstFrame", { screen }),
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
    return (await shellOf(bridge).ask("shell.loadPreferences")).values ?? {};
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
    set: (key, value) => shellOf(bridge).mention("shell.setPreference", { key, value }),
  };
}

/** What Squurl is built from: the app's own notices file. */
export function macLicenses(bridge: SquurlBridge): NonNullable<HostServices["licenses"]> {
  return async () => (await shellOf(bridge).ask("shell.licenses")).packages;
}

/**
 * Media, Quick Look, file intake, the Settings menu item, opening addresses, copying and "Show in
 * Finder" (an original, the library folder, the app) through the shell (BRIDGE.md).
 */
export function macHost(bridge: SquurlBridge): HostServices {
  const { ask, tell, mention } = shellOf(bridge);
  return {
    windowControls: true,
    licenses: macLicenses(bridge),
    mediaUrl: macMediaUrl,
    liftedUrl: macLiftedUrl,
    lifted: macLifted(bridge),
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
      mention("shell.quickLook", {
        items: ids.map((id) => ({ id, variant: "original" })),
        index,
      }),
    closeQuickLook: () => mention("shell.quickLook", { items: [] }),
    intake: macIntake(bridge),
    findsLike: true,
    dragOut: async ({ items, links, notes, grab, pressed }) =>
      operationOf(
        await ask("shell.beginFileDrag", {
          items: items.map((it) => ({ ...it, variant: "original" })),
          links,
          notes,
          grab,
          pressed,
        }),
      ),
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
    reveal: (id) => tell("shell.reveal", { itemId: id }),
    revealItems: (ids) => tell("shell.reveal", { itemIds: ids }),
    copyPicture: (ids) => tell("shell.copyPicture", { itemIds: ids }),
    keepInSight: (ids) => ask("shell.keepInSight", { itemIds: ids }),
    openFile: (id) => tell("shell.openFile", { itemId: id }),
    defaultApp: async (id) => {
      const { opens, name } = await ask("shell.defaultApp", { itemId: id });
      return opens === false ? false : name || null;
    },
    isTooLarge: async (id) => (await ask("shell.defaultApp", { itemId: id })).tooLarge === true,
    share: ({ items, urls, text }, { x, y }) =>
      tell("shell.share", {
        items: items?.map((id) => ({ id, variant: "original" })),
        urls,
        text,
        x,
        y,
      }),
    revealLibrary: () => tell("shell.revealLibrary"),
    revealApp: () => tell("shell.revealApp"),
    chooseFolder: async () => (await ask("shell.chooseFolder")).path ?? null,
    chooseLibrary: async () => (await ask("shell.chooseLibrary")).path ?? null,
    givenLibrary: async () => (await ask("shell.takeLibrary")).path ?? null,
    onLibraryGiven: (listener) => bridge.subscribe("shell.libraryGiven", listener),
    sampleColor: async () => {
      const { cancelled, hex } = await ask("shell.sampleColor");
      return cancelled || !hex ? null : Number.parseInt(hex.slice(1), 16);
    },
    revealFolder: (id) => tell("shell.revealFolder", { id }),
    libraryCopies: async (chosen) =>
      (await ask("shell.libraryCopies", chosen ? { chosen } : {})).copies ?? [],
    openLibraryCopy: (date, chosen) =>
      tell("shell.openLibraryCopy", chosen ? { date, chosen } : { date }),
    libraryFailure: async () => {
      const failure = await ask("shell.libraryFailure");
      return failure.reason ? failure : undefined;
    },
    libraryMended: async () => (await ask("shell.libraryMended")).leftOut === true,
    libraryMendedTold: (show) => tell("shell.libraryMendedTold", { show }),
    relaunch: () => tell("shell.relaunch"),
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
async function shellInfo(bridge: SquurlBridge): Promise<Answers["shell.info"]> {
  try {
    return await shellOf(bridge).ask("shell.info");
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
  const facts = info.macOS ? { macOS: info.macOS } : {};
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
