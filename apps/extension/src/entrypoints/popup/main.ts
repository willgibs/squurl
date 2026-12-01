// The popup: explains the badge from the last save and the connection kept in
// `chrome.storage.session`. It builds its page with text nodes only (names and sites are text from
// outside), makes no network request and fetches no picture.
import { type LastSave, readSession, SESSION, type Session } from "../../last-save.ts";
import { type View, viewFor } from "../../popup-view.ts";

const byId = (id: string) => document.getElementById(id) as HTMLElement;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "") {
  const node = document.createElement(tag);
  if (text !== "") node.textContent = text;
  if (cls !== "") node.className = cls;
  return node;
}

let last: LastSave | undefined;

function render(view: View, kind: string | undefined): void {
  const status = byId("status");
  status.replaceChildren();
  if (view.status !== undefined) {
    status.append(el("span", "", view.status.on ? "dot on" : "dot"), view.status.text);
  }
  const body = byId("body");
  body.replaceChildren(el("h1", view.title), ...view.lines.map((line) => el("p", line)));
  if (view.steps.length > 0) body.append(el("ol"));
  for (const step of view.steps) body.lastElementChild?.append(el("li", step));
  if (view.row !== undefined) {
    const item = el("div", "", "it");
    // Never the saved picture itself (the browser must not fetch it again): a glyph for its kind.
    const glyph = byId(kind === "image" ? "image-glyph" : "link-glyph") as HTMLTemplateElement;
    const th = el("span", "", "th");
    th.append(glyph.content.cloneNode(true));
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
      const button =
        action === "retry" ? el("button", "Try again") : el("button", "Copy address", "ol");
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
  const first = body.querySelector("button");
  if (first !== null && !body.contains(document.activeElement)) first.focus();
}

function act(action: "retry" | "copy", button: HTMLButtonElement): void {
  const target = last;
  if (target === undefined) return;
  if (action === "retry") {
    button.disabled = true;
    void chrome.runtime.sendMessage({ type: "retry", id: target.id }).catch(() => undefined);
  } else {
    void navigator.clipboard.writeText(target.address).catch(() => undefined);
  }
}

function show(session: Session): void {
  last = session.last;
  render(viewFor(session), session.last?.kind);
}

async function load(): Promise<void> {
  show(readSession(await chrome.storage.session.get([SESSION.last, SESSION.connection])));
}

// A held Return or Space repeats its key: only the first press may press a button.
document.addEventListener(
  "keydown",
  (event) => {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
  },
  true,
);

chrome.storage.session.onChanged.addListener(() => void load());
void load();
// Pictures of each state are taken with storage filled by the test and nothing asked of the host.
const still = import.meta.env.MODE === "e2e" && location.search.includes("__squurlTestStill");
if (!still) void chrome.runtime.sendMessage({ type: "opened" }).catch(() => undefined);
