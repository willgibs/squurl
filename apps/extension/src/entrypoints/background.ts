// Service worker: three context-menu items, the action's badge and the last save the popup
// explains. There are no content scripts and no `externally_connectable`; the one message
// listener takes only this extension's own popup page. So nothing a page does reaches this code;
// requests are built only here, from the browser's own context-menu event (or the popup's Try
// again, which repeats one).

import { Indicator } from "../indicator.ts";
import { describeTarget, type LastSave, outcome, readSession, SESSION } from "../last-save.ts";
import type { ClickInfo, SaveKind } from "../request.ts";
import { askStatus, HOST_NAME, type Send, save, withExtensionVersion } from "../save.ts";
import { BADGE_COLOR, BADGE_TEXT_COLOR, type State } from "../state.ts";

/** Only web addresses are offered: no menu item for data:, blob:, file: or chrome: targets. */
const WEB = ["http://*/*", "https://*/*"];

const MENU: Record<string, { kind: SaveKind; create: chrome.contextMenus.CreateProperties }> = {
  "squurl-image": {
    kind: "image",
    create: { title: "Save image to Squurl", contexts: ["image"], targetUrlPatterns: WEB },
  },
  "squurl-link": {
    kind: "link",
    create: { title: "Save link to Squurl", contexts: ["link"], targetUrlPatterns: WEB },
  },
  "squurl-page": {
    kind: "page",
    create: { title: "Save page to Squurl", contexts: ["page"], documentUrlPatterns: WEB },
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
  ask.then(({ connection }) => session.set({ [SESSION.connection]: connection })).catch(() => {});
  if (badge) await run(async () => (await ask).state);
  else await ask.catch(() => undefined);
}

/** One save: remembered as saving, then as its result if no later save replaced it. */
async function saveAndRemember(
  kind: SaveKind,
  info: ClickInfo,
  title: string | undefined,
  timeoutMs?: number,
): Promise<void> {
  const clicked: ClickInfo = { srcUrl: info.srcUrl, linkUrl: info.linkUrl, pageUrl: info.pageUrl };
  const record: LastSave = {
    id: crypto.randomUUID(),
    phase: "saving",
    kind,
    ...describeTarget(kind, clicked, title),
    at: Date.now(),
    retry: title === undefined ? { info: clicked } : { info: clicked, title },
  };
  await session.set({ [SESSION.last]: record }).catch(() => undefined);
  await run(async () => {
    const state = await save(send, kind, clicked, title, timeoutMs);
    if ((await readLast().catch(() => undefined))?.id === record.id) {
      await session.set({ [SESSION.last]: { ...record, ...outcome(state) } }).catch(() => {});
    }
    return state;
  }, true);
}

/** Saves already repeated by Try again, so a double click sends one. */
const retried = new Set<string>();

async function onPopupMessage(message: unknown): Promise<void> {
  if (typeof message !== "object" || message === null) return;
  const { type, id } = message as { type?: unknown; id?: unknown };
  if (type === "opened") {
    await indicator.acknowledge(await chrome.action.getBadgeText({}));
    await refreshStatus(false);
  } else if (type === "retry" && typeof id === "string" && !retried.has(id)) {
    // Reserved before the first await, so a second message for the same save sends nothing.
    retried.add(id);
    const last = await readLast();
    if (last?.id !== id || last.phase !== "failed") return;
    await saveAndRemember(last.kind, last.retry.info, last.retry.title);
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
  return saveAndRemember(item.kind, info, title, timeoutMs);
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
  // A save remembered as still saving by a worker that stopped will never be answered.
  readLast()
    .then((last) => {
      if (last?.phase === "saving" && Date.now() - last.at > 1000) {
        return session.set({ [SESSION.last]: { ...last, phase: "failed", reason: "timeout" } });
      }
    })
    .catch(() => undefined);

  chrome.runtime.onInstalled.addListener(() => {
    createMenus();
    void refreshStatus();
  });
  chrome.runtime.onStartup.addListener(() => void refreshStatus());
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
  }
});
