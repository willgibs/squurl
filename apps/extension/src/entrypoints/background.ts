// Service worker: three context-menu items and the action's badge. There are no content scripts,
// no message listeners and no `externally_connectable`, so nothing a page does reaches this code;
// requests are built only here, from the browser's own context-menu event.

import { Indicator } from "../indicator.ts";
import type { SaveKind } from "../request.ts";
import { checkStatus, HOST_NAME, type Send, save } from "../save.ts";
import type { State } from "../state.ts";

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

const send: Send = (message) => chrome.runtime.sendNativeMessage(HOST_NAME, message as object);

const indicator = new Indicator(async (text, title) => {
  await chrome.action.setBadgeText({ text });
  await chrome.action.setTitle({ title });
});

/** Runs one save or status check and shows its result; never leaves a rejection unhandled. */
function run(task: () => Promise<State>): Promise<void> {
  const ticket = indicator.begin();
  return task()
    .then((state) => indicator.show(ticket, state))
    .catch(() => undefined);
}

const refreshStatus = () => run(() => checkStatus(send));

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
  return run(() => save(send, item.kind, info, tab?.title, timeoutMs));
}

function createMenus(): void {
  chrome.contextMenus.removeAll(() => {
    for (const [id, item] of Object.entries(MENU)) {
      chrome.contextMenus.create({ id, ...item.create });
    }
  });
}

export default defineBackground(() => {
  chrome.action
    .getBadgeText({})
    .then((text) => indicator.clearStaleCheck(text))
    .catch(() => undefined);

  chrome.runtime.onInstalled.addListener(() => {
    createMenus();
    void refreshStatus();
  });
  chrome.runtime.onStartup.addListener(() => void refreshStatus());
  chrome.action.onClicked.addListener(() => void refreshStatus());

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
