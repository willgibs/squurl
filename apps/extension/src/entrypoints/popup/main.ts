// The popup: explains the badge from the last save and the connection kept in
// `chrome.storage.session`. It builds its page with text nodes only (names and sites are text from
// outside), makes no network request and fetches no picture: the small picture of a capture or a
// saved page is a `data:` URL the worker made from the bytes it sent. Only the wall of Choose
// Pictures… loads any, in a frame of its own (wall-panel.ts).

import { NOTE_MAX } from "../../after-save.ts";
import { addsPicture, keepAddsPicture } from "../../kept.ts";
import { type LastSave, readSession, SESSION, type Session } from "../../last-save.ts";
import { type Action, type AfterView, type TabKind, type View, viewFor } from "../../popup-view.ts";
import { askForPage } from "../../scripting.ts";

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
let reading = false;
/** Whether the tab the popup opened over can be saved; a web page until the browser says. */
let tab: TabKind = "web";
/** Its address, once the browser has said it. */
let front: string | undefined;

const place = byId("place") as HTMLSelectElement;
const note = byId("note") as HTMLTextAreaElement;
/** What the two parts under a save stand for now, and how the note is kept there. */
let after: AfterView | undefined;
/** The save that this panel saw begin: the caret waits in its line once it is in. */
let begun: string | undefined;
/** The line's own way to the worker, which keeps what is written even as the panel closes. */
let line: chrome.runtime.Port | undefined;

const kept = () => after?.note ?? "";
const written = () => note.value.trim() !== kept().trim();
const write = (keep: boolean) => {
  if (after === undefined) return;
  if (line === undefined) {
    line = chrome.runtime.connect({ name: `note:${after.id}` });
    line.onDisconnect.addListener(() => {
      line = undefined;
    });
  }
  line.postMessage({ note: note.value, keep });
};
const markNote = () => {
  const of = after?.said?.of === "note" ? after.said : undefined;
  byId("note-mark").textContent = written() ? "⏎" : of && !of.problem ? "✓" : "";
  byId("note-said").textContent = of?.problem ?? "";
};

function renderAfter(next: AfterView | undefined): void {
  const other = next?.id !== after?.id;
  const was = kept();
  const clean = !written();
  if (other) {
    line?.disconnect();
    line = undefined;
  }
  after = next;
  byId("to").hidden = next === undefined;
  byId("why").hidden = next?.note === undefined;
  if (next === undefined) return;
  byId("words").textContent = next.words;
  place.replaceChildren(
    ...next.choices.map(({ id, name }) => {
      const option = el("option", name);
      option.value = id ?? "";
      return option;
    }),
  );
  place.value = next.place ?? "";
  place.disabled = !next.open || next.choices.length < 2;
  // What is being written stays as it is, whatever comes in meanwhile.
  if (other || (clean && was !== kept())) note.value = kept();
  markNote();
  if (other && begun === next.id && next.note !== undefined) note.focus({ preventScroll: true });
}

const LABELS: Record<Action, [string, string]> = {
  retry: ["Try Again", ""],
  copy: ["Copy Address", "ol"],
  show: ["Show in Squurl", ""],
  open: ["Open Squurl", ""],
  stop: ["Stop", "ol"],
};

let drawn = "";

function render(view: View, kind: string | undefined): void {
  // The same again would close an open menu, and be read out twice.
  const now = JSON.stringify([view, kind]);
  if (now === drawn) return;
  drawn = now;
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
  if (view.after !== undefined) {
    // The title is a label and its control, which are not read out by themselves as they change.
    const { words, choices, place } = view.after;
    const name = choices.find((one) => one.id === place)?.name ?? "";
    body.prepend(el("h1", `${words} ${name}`, "heard"));
  } else if (view.title !== "") body.prepend(el("h1", view.title));
  if (view.after?.said?.of === "place" && view.after.said.problem !== undefined) {
    body.append(el("p", view.after.said.problem));
  }
  renderAfter(view.after);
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
      const sign =
        kind === "image" || kind === "pictures" ? "image" : kind === "video" ? "video" : "link";
      const glyph = byId(`${sign}-glyph`) as HTMLTemplateElement;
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
  if (view.progress !== undefined) {
    const track = el("div", "", "track");
    track.role = "progressbar";
    track.ariaLabel = view.title;
    track.ariaValueNow = String(Math.round(view.progress * 100));
    const done = el("div");
    done.style.width = `${view.progress * 100}%`;
    track.append(done);
    body.append(track);
  }
  const bar = byId("actions");
  bar.hidden = view.actions.length === 0;
  bar.replaceChildren(
    ...view.actions.map((action) => {
      const button = el("button", ...LABELS[action]);
      button.type = "button";
      // The second click of a double click (detail 2) may land on the button that replaced this
      // one when the repeated save failed fast: only a first click acts.
      button.addEventListener("click", (event) => {
        if (event.detail <= 1) act(action, button);
      });
      return button;
    }),
  );
  byId("foot").textContent = view.foot;
  // A failure puts the focus on Try again, as built; Show and Open wait for a click or Tab, as
  // the board draws them (no ring).
  const first = bar.querySelector("button");
  if (view.actions[0] === "retry" && first !== null && !bar.contains(document.activeElement)) {
    first.focus();
  }
}

const tell = (message: object) => void chrome.runtime.sendMessage(message).catch(() => undefined);

/** Asked for here, inside the press; the worker reads the page and gives it back. */
function askAndTell(message: object): void {
  // Refused or not, the worker is told: it finds out, and says what became of it.
  void askForPage()
    .catch(() => false)
    .then(() => tell(message));
}

function act(action: Action, button: HTMLButtonElement): void {
  if (action === "stop") {
    button.disabled = true;
    tell({ type: "stop" });
    return;
  }
  if (action === "retry" && last?.kind === "whole") {
    button.disabled = true;
    askAndTell({ type: "whole" });
    return;
  }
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
  reading = session.reading !== undefined;
  if (last?.phase === "saving") begun = last.id;
  render(viewFor({ ...session, tab, front }), session.last?.kind);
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
  if (event.detail <= 1) askAndTell({ type: "savePage", pictured: isOn() });
});
byId("capture").addEventListener("click", (event) => {
  if (event.detail <= 1) tell({ type: "capture" });
});
byId("whole").addEventListener("click", (event) => {
  if (event.detail <= 1) askAndTell({ type: "whole" });
});
byId("pictures").addEventListener("click", async (event) => {
  if (event.detail > 1) return;
  // Inside the press, before anything else; the wall's own code comes only now.
  const asked = askForPage().catch(() => false);
  const { openWall } = await import("../../wall-panel.ts");
  // A press of a key has no place to it.
  await openWall(asked, askForPage, event.detail === 0);
});
withPicture.addEventListener("click", () => {
  turn(!isOn());
  // What could not be kept is not shown as if it were.
  void keepAddsPicture(isOn()).catch(async () => turn(await addsPicture()));
});

place.addEventListener("change", () => {
  if (after !== undefined) tell({ type: "place", id: after.id, to: place.value || null });
});
note.addEventListener("input", () => {
  if (note.value.length > NOTE_MAX) note.value = note.value.slice(0, NOTE_MAX);
  write(false);
  markNote();
});
note.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    if (written() && !event.repeat) write(true);
  } else if (event.key === "Escape" && written()) {
    // Escape gives up what was written; the next one closes the panel, as ever.
    event.preventDefault();
    note.value = kept();
    write(false);
    markNote();
  }
});
note.addEventListener("blur", () => {
  if (written()) write(true);
});

// A held Return or Space repeats its key: only the first press may press a button.
document.addEventListener(
  "keydown",
  (event) => {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
    // While a page is read Escape stops that, and the panel stays to be used again.
    if (event.key === "Escape" && reading) {
      event.preventDefault();
      tell({ type: "stop" });
    }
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
      if (!asTab) front = active?.url;
    })
    .catch(() => undefined)
    .finally(() => void load());
  tell({ type: "opened" });
}
