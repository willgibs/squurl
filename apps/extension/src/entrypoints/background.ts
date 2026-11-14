// Service worker: three context-menu items and the action's badge. There are no content scripts,
// no message listeners and no `externally_connectable`, so nothing a page does reaches this code;
// requests are built only here, from the browser's own context-menu event.

import type { ClickInfo, SaveKind } from "../request.ts";
import { checkStatus, HOST_NAME, type Send, save } from "../save.ts";
import { badgeFor, type State } from "../state.ts";

const MENU: Record<
  string,
  { kind: SaveKind; title: string; context: `${chrome.contextMenus.ContextType}` }
> = {
  "squurl-image": { kind: "image", title: "Save image to Squurl", context: "image" },
  "squurl-link": { kind: "link", title: "Save link to Squurl", context: "link" },
  "squurl-page": { kind: "page", title: "Save page to Squurl", context: "page" },
};

const send: Send = (message) => chrome.runtime.sendNativeMessage(HOST_NAME, message as object);

async function show(state: State): Promise<void> {
  const badge = badgeFor(state);
  await chrome.action.setBadgeText({ text: badge.text });
  await chrome.action.setTitle({ title: badge.title });
}

async function refreshStatus(): Promise<void> {
  await show(await checkStatus(send));
}

function createMenus(): void {
  chrome.contextMenus.removeAll(() => {
    for (const [id, item] of Object.entries(MENU)) {
      chrome.contextMenus.create({ id, title: item.title, contexts: [item.context] });
    }
  });
}

export default defineBackground(() => {
  chrome.runtime.onInstalled.addListener(() => {
    createMenus();
    void refreshStatus();
  });
  chrome.runtime.onStartup.addListener(() => void refreshStatus());
  chrome.action.onClicked.addListener(() => void refreshStatus());

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    const item = typeof info.menuItemId === "string" ? MENU[info.menuItemId] : undefined;
    if (item === undefined) return;
    void save(send, item.kind, info, tab?.title).then(show);
  });

  // Only in the end-to-end build (`wxt build --mode e2e`): a way to run a save without driving
  // Chrome's native context menu. The production bundle does not contain it.
  if (import.meta.env.MODE === "e2e") {
    const hooks = globalThis as Record<string, unknown>;
    hooks["__squurlTestSave"] = (kind: SaveKind, info: ClickInfo, title: string) =>
      save(send, kind, info, title).then(show);
    hooks["__squurlTestStatus"] = () => refreshStatus();
  }
});
