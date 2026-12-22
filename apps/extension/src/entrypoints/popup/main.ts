// The popup: explains the badge from the last save and the connection kept in
// `chrome.storage.session`. It builds its page with text nodes only (names and sites are text from
// outside), makes no network request and fetches no picture: the small picture of a capture or a
// saved page is a `data:` URL the worker made from the bytes it sent.
import { addsPicture, keepAddsPicture } from "../../kept.ts";
import { type LastSave, readSession, SESSION, type Session } from "../../last-save.ts";
import { type Action, type TabKind, type View, viewFor } from "../../popup-view.ts";

const byId = (id: string) => document.getElementById(id) as HTMLElement;
/** Whether a saved page comes with a picture of what the tab shows; it holds for the menu too. */
const withPicture = byId("with-picture");
const isOn = () => withPicture.ariaChecked === "true";
const turn = (on: boolean) => {
  withPicture.ariaChecked = String(on);
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "") {
  const node = document.createElement(tag);
  if (text !== "") node.textContent = text;
  if (cls !== "") node.className = cls;
  return node;
}

let last: LastSave | undefined;
/** Whether the tab the popup opened over can be saved; a web page until the browser says. */
let tab: TabKind = "web";

const LABELS: Record<Action, [string, string]> = {
  retry: ["Try Again", ""],
  copy: ["Copy Address", "ol"],
  show: ["Show in Squurl", ""],
  open: ["Open Squurl", ""],
};

function render(view: View, kind: string | undefined): void {
  const status = byId("status");
  status.replaceChildren();
  if (view.status !== undefined) {
    status.append(el("span", "", view.status.on ? "dot on" : "dot"), view.status.text);
  }
  const rows = byId("rows");
  rows.hidden = view.rows === undefined;
  rows.classList.toggle("off", view.rows === "off");
  for (const button of rows.querySelectorAll("button")) button.disabled = view.rows !== "on";
  const body = byId("body");
  body.replaceChildren(...view.lines.map((line) => el("p", line)));
  if (view.title !== "") body.prepend(el("h1", view.title));
  if (view.steps.length > 0) body.append(el("ol"));
  for (const step of view.steps) body.lastElementChild?.append(el("li", step));
  if (view.row !== undefined) {
    const item = el("div", "", "it");
    // Never a saved picture's address (the browser must not fetch it again): a glyph for its
    // kind, or the small picture of what the tab showed, which is already here as a `data:` URL.
    const th = el("span", "", "th");
    if (view.row.thumb !== undefined) {
      const img = el("img");
      img.src = view.row.thumb;
      img.alt = "";
      th.append(img);
    } else {
      const glyph = byId(kind === "image" ? "image-glyph" : "link-glyph") as HTMLTemplateElement;
      th.append(glyph.content.cloneNode(true));
    }
    item.append(th);
    const tx = el("div", "", "tx");
    const name = el("div", view.row.name, "a");
    const detail = el("div", view.row.detail, "b");
    name.dir = "auto";
    detail.dir = "auto";
    tx.append(name, detail);
    item.append(tx);
    body.append(item);
  }
  if (view.actions.length > 0) {
    const bar = el("div", "", "bt");
    for (const action of view.actions) {
      const button = el("button", ...LABELS[action]);
      button.type = "button";
      // The second click of a double click (detail 2) may land on the button that replaced this
      // one when the repeated save failed fast: only a first click acts.
      button.addEventListener("click", (event) => {
        if (event.detail <= 1) act(action, button);
      });
      bar.append(button);
    }
    body.append(bar);
  }
  byId("foot").textContent = view.foot;
  // A failure puts the focus on Try again, as built; Show and Open wait for a click or Tab, as
  // the board draws them (no ring).
  const first = body.querySelector("button");
  if (view.actions[0] === "retry" && first !== null && !body.contains(document.activeElement)) {
    first.focus();
  }
}

const tell = (message: object) => void chrome.runtime.sendMessage(message).catch(() => undefined);

function act(action: Action, button: HTMLButtonElement): void {
  if (action === "open") {
    // Disabled before anything is sent, so a second click sends nothing.
    button.disabled = true;
    tell({ type: "open" });
    return;
  }
  const target = last;
  if (target === undefined) return;
  if (action === "copy") {
    void navigator.clipboard.writeText(target.address).catch(() => undefined);
    return;
  }
  button.disabled = true;
  tell({ type: action, id: target.id });
}

function show(session: Session): void {
  last = session.last;
  render(viewFor({ ...session, tab }), session.last?.kind);
}

/** The switch stands as it was left before anything is shown, whoever asks for it first. */
const switchRead = addsPicture().then(turn);

async function load(): Promise<void> {
  await switchRead;
  show(readSession(await chrome.storage.session.get(Object.values(SESSION))));
}

/** A page the rows can save: http or https (the browser's own pages and other extensions' not). */
function kindOf(url: string | undefined): TabKind {
  return url !== undefined && /^https?:\/\//i.test(url) ? "web" : "other";
}

byId("save-page").addEventListener("click", (event) => {
  if (event.detail <= 1) tell({ type: "savePage", pictured: isOn() });
});
byId("capture").addEventListener("click", (event) => {
  if (event.detail <= 1) tell({ type: "capture" });
});
withPicture.addEventListener("click", () => {
  turn(!isOn());
  // What could not be kept is not shown as if it were.
  void keepAddsPicture(isOn()).catch(async () => turn(await addsPicture()));
});

// A held Return or Space repeats its key: only the first press may press a button.
document.addEventListener(
  "keydown",
  (event) => {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
  },
  true,
);

chrome.storage.session.onChanged.addListener(() => void load());
// Pictures of each state are taken with storage filled by the test and nothing asked of the host;
// `__squurlTestTab=other` stands for a browser's own page.
const still = import.meta.env.MODE === "e2e" && location.search.includes("__squurlTestStill");
if (still) {
  if (location.search.includes("__squurlTestTab=other")) tab = "other";
  void load();
} else {
  // The popup's opening grants `activeTab`, so the tab's address can be read.
  chrome.tabs
    .query({ active: true, currentWindow: true })
    .then(([active]) => {
      // The end-to-end tests open this page in a tab of its own, which is then the active tab:
      // it stands for a web page there (only in the e2e build).
      const asTab =
        import.meta.env.MODE === "e2e" && active?.url?.startsWith(`${location.origin}/popup.html`);
      tab = asTab ? "web" : kindOf(active?.url);
    })
    .catch(() => undefined)
    .finally(() => void load());
  tell({ type: "opened" });
}
