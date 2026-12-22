// Service worker: three context-menu items, the popup's two rows, the action's badge and the last
// save the popup explains. There are no content scripts and no `externally_connectable`; the one
// message listener takes only this extension's own popup page. So nothing a page does reaches this
// code; requests are built only here, from the browser's own context-menu event or a click in the
// popup (Save this page, Capture visible page, Try again, Show in Squurl, Open Squurl).

import { type CaptureFn, makeThumb } from "../capture.ts";
import { Indicator } from "../indicator.ts";
import { addsPicture, beginWithPictures } from "../kept.ts";
import {
  describeTarget,
  finished,
  isOver,
  type LastSave,
  readSession,
  SESSION,
} from "../last-save.ts";
import type { PageCamera } from "../page-picture.ts";
import type { ClickInfo, Picture, SaveKind } from "../request.ts";
import {
  askHost,
  askStatus,
  HOST_NAME,
  oneAtATime,
  type Send,
  save,
  saveCapture,
  savePage,
  withExtensionVersion,
} from "../save.ts";
import { BADGE_COLOR, BADGE_TEXT_COLOR, type State } from "../state.ts";

/** Only web addresses are offered: no menu item for data:, blob:, file: or chrome: targets. */
const WEB = ["http://*/*", "https://*/*"];

const MENU: Record<string, { kind: SaveKind; create: chrome.contextMenus.CreateProperties }> = {
  "squurl-image": {
    kind: "image",
    create: { title: "Save Image to Squurl", contexts: ["image"], targetUrlPatterns: WEB },
  },
  "squurl-link": {
    kind: "link",
    create: { title: "Save Link to Squurl", contexts: ["link"], targetUrlPatterns: WEB },
  },
  "squurl-page": {
    kind: "page",
    create: { title: "Save Page to Squurl", contexts: ["page"], documentUrlPatterns: WEB },
  },
};

const send: Send = withExtensionVersion(
  (message) => chrome.runtime.sendNativeMessage(HOST_NAME, message as object),
  chrome.runtime.getManifest().version,
);

const indicator = new Indicator(async (text, title) => {
  await chrome.action.setBadgeText({ text });
  await chrome.action.setTitle({ title });
});

/** Runs one save or status check and shows its result; never leaves a rejection unhandled. */
function run(task: () => Promise<State>, isSave = false): Promise<void> {
  const ticket = indicator.begin(isSave);
  return task()
    .then((state) => indicator.show(ticket, state))
    .catch(() => undefined);
}

const session = chrome.storage.session;

async function readLast(): Promise<LastSave | undefined> {
  return readSession(await session.get(SESSION.last)).last;
}

/** Asks the host for its status; `badge` false (the popup) only updates the header. */
async function refreshStatus(badge = true): Promise<void> {
  const ask = askStatus(send);
  ask
    .then(({ connection, waiting }) =>
      session.set({ [SESSION.connection]: connection, [SESSION.waiting]: waiting ?? 0 }),
    )
    .catch(() => {});
  if (badge) await run(async () => (await ask).state);
  else await ask.catch(() => undefined);
}

/** The tab the popup was opened over: the active tab of the window last in front. */
async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

/** The browser's picture of what a window's active tab shows (the popup's `activeTab` grant). */
const captureOf =
  (windowId: number): CaptureFn =>
  (options) =>
    chrome.tabs.captureVisibleTab(windowId, options);

/** The picture of a page in a tab: only while that tab is the one its window shows. */
const cameraOf = (tab: Pick<chrome.tabs.Tab, "id" | "windowId">): PageCamera => ({
  capture: captureOf(tab.windowId),
  shown: async () => {
    const [front] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    return front !== undefined && front.id === tab.id ? front.url : undefined;
  },
});

/** Whether this worker has begun a save. */
let begun = false;

/**
 * One save: remembered as saving, then as its result if no later save replaced it. `tab` is the one
 * the person saved from; a page comes with a picture of what it shows when `pictured` says so.
 */
async function saveAndRemember(
  kind: SaveKind,
  info: ClickInfo,
  title: string | undefined,
  { timeoutMs, tab, pictured = false, incognito = tab?.incognito === true }: SaveOptions = {},
): Promise<void> {
  begun = true;
  const clicked: ClickInfo = { srcUrl: info.srcUrl, linkUrl: info.linkUrl, pageUrl: info.pageUrl };
  const record: LastSave = {
    id: crypto.randomUUID(),
    phase: "saving",
    kind,
    ...describeTarget(kind, clicked, title),
    at: Date.now(),
    retry: title === undefined ? { info: clicked } : { info: clicked, title },
    ...(incognito && { incognito }),
  };
  await session.set({ [SESSION.last]: record }).catch(() => undefined);
  const current = async () => (await readLast().catch(() => undefined))?.id === record.id;
  const keepThumb = async (picture: Picture) => {
    if (incognito) return;
    const thumb = await makeThumb(picture);
    if (thumb === undefined) return;
    record.thumb = thumb;
    if (await current()) await session.set({ [SESSION.last]: record });
  };
  await run(async () => {
    let state: State;
    if (kind === "capture") {
      const capture = captureOf(tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT);
      state = await saveCapture(send, capture, clicked, title, keepThumb, timeoutMs);
    } else if (kind === "page" && tab !== undefined && pictured && (await addsPicture())) {
      state = await savePage(send, cameraOf(tab), clicked, title, keepThumb, timeoutMs);
    } else {
      state = await save(send, kind, clicked, title, timeoutMs);
    }
    if (await current()) {
      await session.set({ [SESSION.last]: finished(record, state) }).catch(() => {});
    }
    return state;
  }, true);
}

interface SaveOptions {
  timeoutMs?: number | undefined;
  tab?: chrome.tabs.Tab | undefined;
  /** Where the switch that is kept (kept.ts) decides; false leaves the picture out all the same. */
  pictured?: boolean;
  /** As the tab says, unless Try Again repeats a save from an incognito window elsewhere. */
  incognito?: boolean;
}

/** What was saved from an incognito window is forgotten when the last of them has closed. */
async function forgetIncognito(): Promise<void> {
  if (isOver(await readLast(), await chrome.windows.getAll())) await session.remove(SESSION.last);
}

/** Saves already repeated by Try again, so a double click sends one. */
const retried = new Set<string>();
/** A show or an open on its way to the host: a second click meanwhile sends nothing. */
const once = oneAtATime();

/** The popup's rows: the page the popup was opened over, saved or captured. */
async function fromPanel(kind: "page" | "capture", pictured = false): Promise<void> {
  const tab = await activeTab();
  if (tab === undefined) return;
  const title = typeof tab.title === "string" ? tab.title : undefined;
  await saveAndRemember(kind, { pageUrl: tab.url }, title, { tab, pictured });
}

/**
 * Show in Squurl (the last save's item) or Open Squurl. When the host says no (Squurl closed
 * meanwhile, or no app to open), the status is asked again, so the popup redraws.
 */
function toApp(key: string, message: { host: "show"; item: string } | { host: "open" }) {
  return once(key, async () => {
    if (!(await askHost(send, message))) await refreshStatus(false);
  });
}

async function onPopupMessage(message: unknown): Promise<void> {
  if (typeof message !== "object" || message === null) return;
  const { type, id, pictured } = message as { type?: unknown; id?: unknown; pictured?: unknown };
  if (type === "opened") {
    await indicator.acknowledge(await chrome.action.getBadgeText({}));
    await refreshStatus(false);
  } else if (type === "retry" && typeof id === "string" && !retried.has(id)) {
    // Reserved before the first await, so a second message for the same save sends nothing.
    retried.add(id);
    const last = await readLast();
    if (last?.id !== id || last.phase !== "failed") return;
    if (last.kind === "capture") await fromPanel("capture");
    else {
      // A page gets a new picture only when it is still the one in front.
      const tab = last.kind === "page" ? await activeTab() : undefined;
      const { info, title } = last.retry;
      const incognito = last.incognito === true || tab?.incognito === true;
      await saveAndRemember(last.kind, info, title, { tab, pictured: true, incognito });
    }
  } else if (type === "savePage") {
    // The switch as the person saw it: off there leaves the picture out even if that was not kept.
    await fromPanel("page", pictured === true);
  } else if (type === "capture") {
    await fromPanel("capture");
  } else if (type === "show" && typeof id === "string") {
    const last = await readLast();
    if (last?.id === id && last.item !== undefined) {
      await toApp(`show:${id}`, { host: "show", item: last.item });
    }
  } else if (type === "open") {
    // The only way the app is ever started from the browser: the person's click on Open Squurl.
    await toApp("open", { host: "open" });
  }
}

/**
 * A context-menu click. `tab.title` is filled in because using the menu grants `activeTab` for
 * that tab; without the grant it is undefined and the save simply carries no title.
 */
function onMenuClick(
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab | undefined,
  timeoutMs?: number,
): Promise<void> {
  const item = typeof info.menuItemId === "string" ? MENU[info.menuItemId] : undefined;
  if (item === undefined) return Promise.resolve();
  const title = typeof tab?.title === "string" ? tab.title : undefined;
  return saveAndRemember(item.kind, info, title, { timeoutMs, tab, pictured: true });
}

function createMenus(): void {
  chrome.contextMenus.removeAll(() => {
    for (const [id, item] of Object.entries(MENU)) {
      chrome.contextMenus.create({ id, ...item.create });
    }
  });
}

export default defineBackground(() => {
  chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR }).catch(() => undefined);
  chrome.action.setBadgeTextColor({ color: BADGE_TEXT_COLOR }).catch(() => undefined);
  chrome.action
    .getBadgeText({})
    .then((text) => indicator.clearStaleCheck(text))
    .catch(() => undefined);
  // A save remembered as still saving by a worker that stopped will never be answered. Once this
  // one has begun a save of its own, the record is that save's.
  readLast()
    .then((last) => {
      if (last?.phase === "saving" && !begun) {
        const lost = finished(last, { kind: "problem", reason: "timeout" });
        return session.set({ [SESSION.last]: lost });
      }
    })
    .catch(() => undefined);

  chrome.runtime.onInstalled.addListener(({ reason }) => {
    // Pictures are on at first. Should this fail they begin as off, and the panel says so.
    if (reason === "install") void beginWithPictures().catch(() => undefined);
    createMenus();
    void refreshStatus();
  });
  chrome.runtime.onStartup.addListener(() => void refreshStatus());
  chrome.windows.onRemoved.addListener(() => void forgetIncognito().catch(() => undefined));
  // A click on the icon opens the popup (`action.default_popup`); the popup says it opened.
  const popupUrl = chrome.runtime.getURL("/popup.html");
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && sender.url?.split(/[?#]/)[0] === popupUrl) {
      void onPopupMessage(message).catch(() => undefined);
    }
    return false;
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => void onMenuClick(info, tab));

  // Only in the end-to-end build (`wxt build --mode e2e`): runs the real menu-click handler with a
  // real tab from `chrome.tabs.get`, since Playwright cannot drive Chrome's native context menu. `import.meta.env.MODE` is replaced at build time, so the
  // production bundle does not contain this block (scripts/check-build.ts fails the build if it
  // does).
  if (import.meta.env.MODE === "e2e") {
    const hooks = globalThis as Record<string, unknown>;
    // Resolves with the badge as it stood right after the save, before the check mark's timer.
    hooks["__squurlTestMenuClick"] = async (
      info: Omit<chrome.contextMenus.OnClickData, "editable">,
      tabId?: number,
      ms?: number,
    ) => {
      const tab = tabId === undefined ? undefined : await chrome.tabs.get(tabId);
      await onMenuClick({ editable: false, ...info }, tab, ms);
      return {
        text: await chrome.action.getBadgeText({}),
        title: await chrome.action.getTitle({}),
      };
    };
    hooks["__squurlTestStatus"] = () => refreshStatus();
    // The popup's messages, as its page sends them (the rows, Show and Open).
    hooks["__squurlTestPopup"] = (message: unknown) => onPopupMessage(message);
  }
});
