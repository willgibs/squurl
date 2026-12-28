// Service worker: four context-menu items, the popup's three rows, the action's badge and the last
// save the popup explains. There are no content scripts and no `externally_connectable`; the one
// message listener takes only this extension's own popup page. So nothing a page does reaches this
// code; requests are built only here, from the browser's own context-menu event or a click in the
// popup (Save this page, Choose pictures and the ones chosen, Capture visible page, Capture whole
// page, Stop, Try again, Show in Squurl, Open Squurl). Two of them run something in a page: Choose
// pictures and Capture whole page (scripting.ts).

import { type After, type Asked, noteParams, placeParams } from "../after-save.ts";
import { type CaptureFn, fromDataUrl, makeThumb } from "../capture.ts";
import { Indicator } from "../indicator.ts";
import { addsPicture, beginWithPictures } from "../kept.ts";
import {
  describeTarget,
  finished,
  finishedPictures,
  isOver,
  type LastSave,
  marksOf,
  type Reading,
  readSession,
  SESSION,
  whatOf,
} from "../last-save.ts";
import { type Makers, makersFrom } from "../maker.ts";
import type { PageCamera } from "../page-picture.ts";
import { type PagePictures, picturesOf } from "../page-pictures.ts";
import {
  type Chosen,
  type ClickInfo,
  chosenFrom,
  cleanTitle,
  type Picture,
  type SaveKind,
} from "../request.ts";
import {
  amendSave,
  askHost,
  askPlaces,
  askStatus,
  HOST_NAME,
  oneAtATime,
  type Send,
  save,
  saveCapture,
  savePage,
  savePictures,
  saveWhole,
  withExtensionVersion,
} from "../save.ts";
import {
  askForPage,
  giveBackPage,
  lookForMakers,
  lookForPictures,
  mayReadPage,
  runInPage,
} from "../scripting.ts";
import { BADGE_COLOR, BADGE_TEXT_COLOR, type State } from "../state.ts";
import { Ended, type Extent, join, readPage, topThumb } from "../whole-page.ts";

/** Only web addresses are offered: no menu item for data:, blob:, file: or chrome: targets. */
const WEB = ["http://*/*", "https://*/*"];

const MENU: Record<string, { kind: SaveKind; create: chrome.contextMenus.CreateProperties }> = {
  "squurl-image": {
    kind: "image",
    create: { title: "Save Image to Squurl", contexts: ["image"], targetUrlPatterns: WEB },
  },
  // Offered on every video of a web page, also on one that only streams: that one is told so.
  "squurl-video": {
    kind: "video",
    create: { title: "Save Video to Squurl", contexts: ["video"], documentUrlPatterns: WEB },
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

/** Asks for the collections, and where new saves go. Only the panel shows them. */
async function refreshPlaces(): Promise<void> {
  const places = await askPlaces(send);
  if (places !== undefined) await session.set({ [SESSION.places]: places }).catch(() => undefined);
}

/** What is asked of a save goes one after the other, each from what the last one left. */
let amending: Promise<unknown> = Promise.resolve();
/** What is known of the saves that were asked about, also once a later one has their place. */
const known = new Map<string, After>();

/** Changes the place or the note of the save with this id, where `ask` finds something to change. */
function amend(id: string, ask: (after: After) => Asked | undefined): Promise<unknown> {
  amending = amending
    .then(async () => {
      const last = await readLast();
      const after = known.get(id) ?? (last?.id === id ? last.after : undefined);
      const params = after && ask(after);
      if (after === undefined || params === undefined) return;
      const next = await amendSave(send, after, params);
      known.set(id, next);
      const now = await readLast();
      if (now?.id === id) await session.set({ [SESSION.last]: { ...now, after: next } });
    })
    .catch(() => undefined);
  return amending;
}

/**
 * The line on why, while the panel is open. What was written and not given up is kept however the
 * panel closes: with Return, with a click elsewhere, or with the browser's own window going.
 */
function onNote(port: chrome.runtime.Port): void {
  const id = port.name.slice("note:".length);
  const first = readLast();
  void first.then((last) => {
    if (last?.id === id && last.after !== undefined && !known.has(id)) known.set(id, last.after);
  });
  let draft: string | undefined;
  const keep = (text: string) =>
    void first.then(() => amend(id, (after) => noteParams(after, text)));
  port.onMessage.addListener((message: { note?: unknown; keep?: unknown }) => {
    if (typeof message?.note !== "string") return;
    draft = message.keep === true ? undefined : message.note;
    if (message.keep === true) keep(message.note);
  });
  port.onDisconnect.addListener(() => {
    if (draft !== undefined) keep(draft);
  });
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
  {
    timeoutMs,
    tab,
    pictured = false,
    incognito = tab?.incognito === true,
    whole,
    maker,
  }: SaveOptions = {},
): Promise<void> {
  begun = true;
  const clicked: ClickInfo = { srcUrl: info.srcUrl, linkUrl: info.linkUrl, pageUrl: info.pageUrl };
  // Try Again sends what was read the first time.
  if (info.maker !== undefined) clicked.maker = info.maker;
  const record: LastSave = {
    id: crypto.randomUUID(),
    phase: "saving",
    kind,
    ...describeTarget(kind, clicked, title),
    at: Date.now(),
    retry: title === undefined ? { info: clicked } : { info: clicked, title },
    ...(incognito && { incognito }),
    ...(whole?.thumb !== undefined && { thumb: whole.thumb }),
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
    const said = await maker;
    if (said !== undefined) clicked.maker = said;
    let state: State;
    if (kind === "whole") {
      const made = await whole?.make();
      if (made !== undefined && "extent" in made) {
        if (Object.keys(made.extent).length > 0) record.extent = made.extent;
        state = await saveWhole(send, made.picture, clicked, title, new Date(), timeoutMs);
      } else state = made ?? { kind: "problem", reason: "capture_refused" };
    } else if (kind === "capture") {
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
  /** The picture of a whole page, once it is read, or why there is none. */
  whole?: { make(): Promise<Whole | State>; thumb?: string | undefined };
  /** Who the page says made what is saved, once it was asked. Never rejects. */
  maker?: Promise<string | undefined> | undefined;
}

interface Whole {
  picture: Picture;
  extent: Extent;
}

/** The page that is being read from top to bottom; one at a time. */
let reading: AbortController | undefined;
/** Pages that are being asked who made what is in them. */
let asking = 0;

/**
 * The permission to run something in a page is given back whenever no page is being read: a browser
 * that closed meanwhile keeps it. The second look is for a press whose message is on its way.
 */
async function giveBackIfIdle(): Promise<void> {
  if (reading !== undefined || asking > 0 || !(await mayReadPage())) return;
  await new Promise((done) => setTimeout(done, 1000));
  if (reading === undefined && asking === 0) await giveBackPage();
}

/** A save does not wait longer than this for the name of who made it. */
const MAKER_MS = 1_500;

/**
 * Who the page in this tab says made what is in it. `asked` is the answer to the permission, which is
 * given back afterwards. Never rejects: a page that says nothing, or not in time, is saved as it is.
 */
async function makersIn(
  tab: chrome.tabs.Tab | undefined,
  asked: Promise<boolean>,
): Promise<Makers | undefined> {
  asking += 1;
  try {
    if (!(await asked) || tab?.id === undefined) return undefined;
    return makersFrom(await within(lookForMakers(tab.id), MAKER_MS), tab.url);
  } catch {
    return undefined;
  } finally {
    asking -= 1;
    if (asking === 0 && reading === undefined) await giveBackPage().catch(() => undefined);
  }
}

/** What a step in the page or a picture may take before the page counts as not answering. */
const STEP_MS = 8_000;
/** The same for a page that is scrolled to its end and back for its pictures. */
const SCROLL_MS = 16_000;
function within<T>(work: Promise<T>, ms = STEP_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Capture Whole Page, after the press has asked for the permission. The panel may close meanwhile;
 * Stop ends it with nothing left behind, and the last save as it was.
 */
async function captureWhole(): Promise<void> {
  if (reading !== undefined) return;
  const own = new AbortController();
  reading = own;
  const ticket = indicator.begin(true);
  let tab: chrome.tabs.Tab | undefined;
  let thumb: string | undefined;
  let take: (() => Promise<Whole | State>) | undefined;
  try {
    tab = await activeTab();
    const { id, windowId, incognito } = tab ?? {};
    if (tab === undefined || id === undefined || windowId === undefined) return;
    const now: Reading = { name: cleanTitle(tab.title) ?? "", done: 0, of: 0 };
    const show = async () => {
      if (reading === own) await session.set({ [SESSION.reading]: now });
    };
    await Promise.all([show(), indicator.reading(ticket)]);
    const read = await readPage({
      signal: own.signal,
      run: (step, at) => within(runInPage(id, step, at)),
      capture: async () => {
        const url = await within(captureOf(windowId)({ format: "png" }));
        const base64 = fromDataUrl(url, "image/png");
        if (base64 === undefined) throw new Error("no picture");
        return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], {
          type: "image/png",
        });
      },
      inFront: async () => {
        const at = await chrome.tabs.get(id).catch(() => undefined);
        return at?.active === true && at.windowId === windowId;
      },
      progress: (done, of, first, box) => {
        Object.assign(now, { done, of });
        void show().catch(() => undefined);
        if (done > 1 || incognito) return;
        void topThumb(first, box).then((small) => {
          if (small === undefined) return;
          thumb = small;
          now.thumb = small;
          return show();
        });
      },
    });
    take = () => join(read);
  } catch (error) {
    const why = error instanceof Ended ? error.why : "capture_refused";
    if (why !== "stopped") take = async () => ({ kind: "problem", reason: why });
  } finally {
    // The page is as it was by now, so nothing more is to run in it.
    if (asking === 0) await giveBackPage().catch(() => undefined);
    reading = undefined;
    await session.remove(SESSION.reading).catch(() => undefined);
    await indicator.show(ticket, { kind: "idle" });
  }
  if (take === undefined || tab === undefined) return;
  const make = take;
  const title = typeof tab.title === "string" ? tab.title : undefined;
  await saveAndRemember("whole", { pageUrl: tab.url }, title, {
    tab,
    whole: {
      thumb,
      make: () =>
        make().catch((error) => ({
          kind: "problem",
          reason:
            error instanceof Ended && error.why !== "stopped" ? error.why : "capture_too_large",
        })),
    },
  });
}

/** The page a wall is of, as its tab gave it, and what is in it. */
interface Wall extends PagePictures {
  page: ClickInfo;
  title?: string | undefined;
}

/**
 * Choose Pictures…, after the press has asked for the permission: what the page in front shows. It
 * goes to the panel that asked and is kept nowhere. Undefined when the browser refused, or while
 * another page is being read.
 */
async function pageWall(scroll: boolean): Promise<Wall | undefined> {
  if (reading !== undefined) return undefined;
  const own = new AbortController();
  reading = own;
  try {
    const tab = await activeTab();
    if (tab?.id === undefined) return undefined;
    const answer = await within(lookForPictures(tab.id, scroll), scroll ? SCROLL_MS : STEP_MS);
    const said = await within(lookForMakers(tab.id), MAKER_MS).catch(() => undefined);
    const makers = makersFrom(said, tab.url);
    const found = picturesOf(answer);
    const pictures = found.pictures.map((picture) => {
      const maker = makers.of(picture.address);
      return maker === undefined ? picture : { ...picture, maker };
    });
    return { ...found, pictures, page: { pageUrl: tab.url }, title: tab.title };
  } catch {
    return undefined;
  } finally {
    if (asking === 0) await giveBackPage().catch(() => undefined);
    reading = undefined;
  }
}

/** The pictures that are being saved; one page's at a time. */
let saving: AbortController | undefined;

/** Saves the pictures chosen in the wall. The panel may close meanwhile; Stop ends it. */
async function saveChosen(
  chosen: Chosen[],
  info: ClickInfo,
  title: string | undefined,
  incognito: boolean,
): Promise<void> {
  if (saving !== undefined || chosen.length === 0) return;
  const own = new AbortController();
  saving = own;
  begun = true;
  const record: LastSave = {
    id: crypto.randomUUID(),
    phase: "saving",
    kind: "pictures",
    ...describeTarget("pictures", info, title),
    at: Date.now(),
    retry: title === undefined ? { info } : { info, title },
    ...(incognito && { incognito }),
  };
  const tell = async (last: LastSave) => {
    // A later save has taken its place by then, and stays.
    const now = (await readLast().catch(() => undefined))?.id;
    if (last.id === now) await session.set({ [SESSION.last]: last }).catch(() => undefined);
  };
  const so = (marks: string) => ({ ...record, chosen: { what: whatOf(chosen), marks, again: [] } });
  try {
    await session
      .set({ [SESSION.last]: so(marksOf(new Array(chosen.length).fill(undefined))) })
      .catch(() => undefined);
    await run(async () => {
      const states = await savePictures(send, chosen, info, title, {
        signal: own.signal,
        progress: (states) => tell(so(marksOf(states))),
      });
      const { last, state } = finishedPictures(record, chosen, states);
      await tell(last);
      return state;
    }, true);
  } finally {
    saving = undefined;
  }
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
  // The panel has asked, in its own press.
  const makers = kind === "page" ? makersIn(tab, mayReadPage()) : undefined;
  const maker = makers?.then((all) => all?.page);
  await saveAndRemember(kind, { pageUrl: tab.url }, title, { tab, pictured, maker });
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
    void giveBackIfIdle().catch(() => undefined);
    await indicator.acknowledge(await chrome.action.getBadgeText({}));
    await Promise.all([refreshStatus(false), refreshPlaces()]);
  } else if (type === "place" && typeof id === "string") {
    const { to } = message as { to?: unknown };
    if (to === null || typeof to === "string") await amend(id, (after) => placeParams(after, to));
  } else if (type === "retry" && typeof id === "string" && !retried.has(id)) {
    // Reserved before the first await, so a second message for the same save sends nothing.
    retried.add(id);
    const last = await readLast();
    if (last?.id !== id || last.kind === "whole") return;
    // Of several pictures some may have failed and the others not.
    if (last.phase !== "failed" && !last.chosen?.again.length) return;
    if (last.kind === "capture") await fromPanel("capture");
    else if (last.kind === "pictures") {
      const { info, title } = last.retry;
      await saveChosen(last.chosen?.again ?? [], info, title, last.incognito === true);
    } else {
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
  } else if (type === "whole") {
    await captureWhole();
  } else if (type === "take") {
    const { pictures, page, title } = message as Record<string, unknown>;
    const { pageUrl } = (page ?? {}) as ClickInfo;
    const tab = await activeTab();
    await saveChosen(chosenFrom(pictures), { pageUrl }, cleanTitle(title), tab?.incognito === true);
  } else if (type === "stop") {
    reading?.abort();
    saving?.abort();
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
  const { kind } = item;
  let maker: Promise<string | undefined> | undefined;
  if (kind !== "link") {
    // In the press, before anything is waited for. Where the browser does not take it for one, a
    // permission that is there already will do.
    const makers = makersIn(tab, askForPage().catch(mayReadPage));
    maker = makers.then((all) => (kind === "page" ? all?.page : all?.of(info.srcUrl ?? "")));
  }
  return saveAndRemember(kind, info, title, { timeoutMs, tab, pictured: true, maker });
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

  // A page that was being read by a worker that stopped is not being read any more.
  setTimeout(() => {
    if (reading === undefined) void session.remove(SESSION.reading).catch(() => undefined);
    void giveBackIfIdle().catch(() => undefined);
  }, 500);
  chrome.permissions.onAdded.addListener(() => void giveBackIfIdle().catch(() => undefined));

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
  chrome.runtime.onConnect.addListener((port) => {
    const { sender, name } = port;
    if (sender?.id !== chrome.runtime.id || sender.url?.split(/[?#]/)[0] !== popupUrl) return;
    if (name.startsWith("note:")) onNote(port);
  });
  chrome.runtime.onMessage.addListener((message, sender, answer) => {
    if (sender.id !== chrome.runtime.id || sender.url?.split(/[?#]/)[0] !== popupUrl) return false;
    if (message?.type === "pictures") {
      // The one message with an answer: the panel shows it, and it is kept nowhere.
      void pageWall(message.scroll === true).then(answer, () => answer(undefined));
      return true;
    }
    void onPopupMessage(message).catch(() => undefined);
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
