// A stand-in for the Mac app's host commands (opening an address, copying, "Show in Finder"):
// each call is recorded, and can be refused or held, so the stories and the interaction tests
// see what the interface asks the host for without a browser, a clipboard or Finder.

import type { Item } from "@squurl/api/types";
import type {
  HostPreferences,
  HostServices,
  HostUpdates,
  LicensePackage,
  UpdateState,
} from "@squurl/app";
import { memoryPreferences } from "@squurl/app/sample";
import { type LatePictures, MockPictures } from "@squurl/core-mock";
import { LICENSES } from "./licensesFixture.ts";

type Command =
  | "openExternal"
  | "copyText"
  | "reveal"
  | "revealLibrary"
  | "revealApp"
  | "chooseFolder"
  | "sampleColor"
  | "revealFolder"
  | "setAppearance"
  | "setTextSize"
  | "licenses"
  | "quickLook"
  | "copyPicture"
  | "keepInSight"
  | "openFile"
  | "defaultApp"
  | "revealItems"
  | "share"
  | "closeQuickLook"
  | "checkForUpdates"
  | "setAutomaticUpdateChecks"
  | "restartToUpdate"
  | "dismissUpdateNote"
  | "acknowledgeUpdated";

declare global {
  interface Window {
    /** `MockOptions.pictures` for every story's library (.storybook/preview.tsx). */
    __latePictures?: LatePictures;
    /** Set before the page loads (an init script) to give a story the fake host. */
    __useFakeHost?: boolean;
    /**
     * Starting values for a story's preferences, as the host keeps them (JSON text): set before
     * the page loads (an init script), e.g. `{ "grid.cardSize": '"large"' }`.
     */
    __storyPreferences?: Record<string, string>;
    /** The story's preferences as they are now: what the interface has kept. */
    __storyPreferencesKept?: HostPreferences;
    __hostMock?: {
      calls: [Command, string][];
      /** A command whose calls are refused. */
      refuse: Command | null;
      /** A command whose calls wait until `release()`. */
      hold: Command | null;
      release(): void;
      /** What the folder panel answers ("Add Folder…", "Locate…"): a path, or null (canceled). */
      folder: string | null;
      /** What the color sampler answers ("Pick a Color on Screen…"): a color, or null (canceled). */
      sampled: number | null;
      /** What `shell.licenses` answers. */
      licenses: LicensePackage[];
      /** What `defaultApp` answers (the card's menu's "Open in …"); null: no app; false: a file
       * that is not opened from Squurl. */
      appName: string | null | false;
    };
    /** The fake host's update state: read it, or set it (as `shell.updateChanged` would). */
    __updateMock?: { state: UpdateState; set(state: UpdateState): void };
  }
}

/** `base` with the host commands, recorded in `window.__hostMock`; with updates when given a state. */
export function withFakeHost(base: HostServices, update?: UpdateState): HostServices {
  const held: (() => void)[] = [];
  const mock: NonNullable<Window["__hostMock"]> = {
    calls: [],
    refuse: null,
    hold: null,
    folder: null,
    sampled: 0x16d85e,
    licenses: LICENSES,
    appName: "Preview",
    release() {
      mock.hold = null;
      for (const go of held.splice(0)) go();
    },
  };
  window.__hostMock = mock;
  const run = (command: Command, value: string): Promise<void> => {
    mock.calls.push([command, value]);
    const go = () =>
      mock.refuse === command ? Promise.reject(new Error("refused")) : Promise.resolve();
    if (mock.hold !== command) return go();
    return new Promise((done, fail) => held.push(() => void go().then(done, fail)));
  };
  return {
    ...base,
    ...(update ? { updates: fakeUpdates(update, run) } : {}),
    openExternal: (url) => run("openExternal", url),
    copyText: (text) => run("copyText", text),
    reveal: (id) => run("reveal", id),
    revealLibrary: () => run("revealLibrary", ""),
    revealApp: () => run("revealApp", ""),
    chooseFolder: () => run("chooseFolder", "").then(() => mock.folder),
    revealFolder: (id) => run("revealFolder", id),
    sampleColor: () => run("sampleColor", "").then(() => mock.sampled),
    licenses: () => run("licenses", "").then(() => mock.licenses),
    macOS: "26.7",
    // Recorded only: the story's scheme stays the workbench's.
    setAppearance: (appearance) => run("setAppearance", appearance),
    setTextSize: (percent) => run("setTextSize", String(percent)),
    // Quick Look never opens: the call is recorded as "<ids joined by a comma>@<index>".
    quickLook: (ids, index) => void run("quickLook", `${ids.join(",")}@${index}`),
    closeQuickLook: () => void run("closeQuickLook", ""),
    copyPicture: (ids) => run("copyPicture", ids.join(",")),
    keepInSight: (ids) =>
      run("keepInSight", ids.join(",")).then(() =>
        ids.length > 5 ? { most: 5, already: 0 } : { kept: ids.length },
      ),
    openFile: (id) => run("openFile", id),
    defaultApp: (id) => run("defaultApp", id).then(() => mock.appName),
    ...(base.isTooLarge ? { isTooLarge: base.isTooLarge } : {}),
    revealItems: (ids) => run("revealItems", ids.join(",")),
    share: (what, at) =>
      run(
        "share",
        `${(what.items ?? []).join(",")}|${(what.urls ?? []).join(",")}|${what.text ?? ""}@${Math.round(at.x)},${Math.round(at.y)}`,
      ),
  };
}

/**
 * The shell's updates as a story sets them: each command recorded (the version or the switch as
 * its value), the state changed only by the story or the test (`window.__updateMock.set`), never
 * by a command, so "Restart to Update" restarts nothing.
 */
function fakeUpdates(
  start: UpdateState,
  run: (command: Command, value: string) => Promise<void>,
): HostUpdates {
  const listeners = new Set<(state: UpdateState) => void>();
  const mock: NonNullable<Window["__updateMock"]> = {
    state: start,
    set(state) {
      mock.state = state;
      for (const l of listeners) l(state);
    },
  };
  window.__updateMock = mock;
  return {
    state: () => Promise.resolve(mock.state),
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check: () => run("checkForUpdates", ""),
    setAutomatic: (on) => run("setAutomaticUpdateChecks", String(on)),
    restart: () => run("restartToUpdate", ""),
    dismissNote: (version) => run("dismissUpdateNote", version),
    acknowledgeUpdated: () => run("acknowledgeUpdated", ""),
  };
}

/**
 * A story's preferences: in memory only and empty at the start of every story, so no picture and
 * no test depends on an earlier one, unless the story (`start`) or the test
 * (`window.__storyPreferences`) hands in starting values.
 */
export function storyPreferences(start: Readonly<Record<string, string>> = {}): HostPreferences {
  const kept = memoryPreferences({ ...start, ...window.__storyPreferences });
  window.__storyPreferencesKept = kept;
  return kept;
}

/**
 * A PDF's first page, as the real core draws it for the card and the focused view: a white page at
 * the item's size with a heading and lines of words in grey. Drawn, never decoded from a file, so
 * screenshots do not wait on it.
 */
export function pdfPage(item: Item): string {
  const w = item.width || 612;
  const h = item.height || 792;
  const margin = Math.round(Math.min(w, h) * 0.11);
  const stroke = Math.max(2, Math.round(h * 0.011));
  const step = Math.round(stroke * 2.4);
  const width = w - 2 * margin;
  let body = `<rect width="${w}" height="${h}" fill="#FFFFFF"/>`;
  body += `<rect x="${margin}" y="${margin}" width="${Math.round(width * 0.55)}" height="${stroke * 2}" fill="#3A3936"/>`;
  // Paragraphs of five lines, the last one short, until the bottom margin.
  for (let y = margin + stroke * 5, n = 0; y + stroke <= h - margin; y += step, n++) {
    if (n % 6 === 5) continue;
    const length = n % 6 === 4 ? 0.62 : 1;
    body += `<rect x="${margin}" y="${y}" width="${Math.round(width * length)}" height="${stroke}" fill="#CFCDC8"/>`;
  }
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`;
}

/**
 * Where the mock makes its pictures late (`__latePictures`), a card's has an address before it is
 * made, with nothing there. The file itself is there with the save, as in the app.
 */
const lately =
  (own: HostServices["mediaUrl"]): HostServices["mediaUrl"] =>
  (item, use, size) =>
    use === "card" && !MockPictures.isMade(item.id) ? "/not-made-yet.png" : own(item, use, size);

/**
 * The stories' picture addresses: a PDF shows its page, as in the real app; every other save shows
 * its colour, so screenshots do not wait on decoding.
 */
export const storyMediaUrl = lately((item) =>
  item.mime === "application/pdf" ? pdfPage(item) : undefined,
);

/**
 * The story's host: with the fake commands when the story or the test asks for them, and its
 * preferences in memory (`storyPreferences`).
 */
export function storyHost(
  base: HostServices,
  fake = false,
  preferences: Readonly<Record<string, string>> = {},
  update?: UpdateState,
): HostServices {
  const host = fake || update || window.__useFakeHost === true ? withFakeHost(base, update) : base;
  const mediaUrl = window.__latePictures ? lately(host.mediaUrl) : host.mediaUrl;
  return { ...host, mediaUrl, preferences: storyPreferences(preferences) };
}
