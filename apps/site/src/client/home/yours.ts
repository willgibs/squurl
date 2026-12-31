// A folder of the visitor's own, dropped anywhere on the page or chosen from the line under the first
// window: the window grows, and the app in it shows those pictures at once. They go to the frame of
// this origin as files and are read there; nothing is sent.
import { droppedOf, MOST, type Own, ownOf, picturesIn } from "../own.ts";
import { KEEP, OWN, type OwnPictures, SAMPLES, type Shows } from "../protocol.ts";
import type { Live } from "./live.ts";
import { wait } from "./scenes.ts";

/** So long something that is missing is said over the app. */
const SAID_MS = 9000;
const pictures = (n: number) => (n === 1 ? "1 picture" : `${n.toLocaleString("en")} pictures`);

/** What there is to say of a library of somebody's own: what is missing from it, or nothing. */
function missing({ count, of, unread }: NonNullable<Shows["own"]>): string {
  if (count === 0) return "No file in it could be read in this browser.";
  if (of > MOST)
    return `This page takes ${MOST}: these are the newest of ${of.toLocaleString("en")}.`;
  if (unread > 0)
    return `${unread} ${unread === 1 ? "file" : "files"} could not be read in this browser.`;
  return "";
}

export function runYours(win: HTMLElement, line: HTMLElement, live: Live): void {
  const choose = line.querySelector("button") as HTMLButtonElement;
  const input = line.querySelector("input") as HTMLInputElement;
  const [invites, has] = [
    line.querySelector(".invites"),
    line.querySelector(".has"),
  ] as HTMLElement[];
  const said = win.querySelector(".corner p") as HTMLElement;
  const own = [...document.querySelectorAll<HTMLElement>("[data-own]")];
  if (!invites || !has) return;

  /** Says something in place of the offer; nothing to say brings the offer back. */
  const tell = (words: string) => {
    invites.hidden = words !== "";
    has.hidden = words === "";
    (has.firstElementChild as HTMLElement).textContent = words;
  };
  live.onShows = ({ own: shown }) => {
    const words = shown ? missing(shown) : "";
    said.textContent = words;
    said.hidden = words === "";
    // The line under the window goes on saying it.
    if (words)
      void wait(SAID_MS).then(() => {
        if (said.textContent === words) said.hidden = true;
      });
    for (const el of own) el.hidden = !shown;
    tell(shown ? words || `${pictures(shown.count)} of yours, in this tab alone.` : "");
  };
  const open = (found: Own | null) => {
    if (!found) {
      tell("No pictures were found in it.");
      void wait(4000).then(() => tell(""));
      return;
    }
    live.grow(choose);
    live.post({ type: OWN, ...found } satisfies OwnPictures);
  };

  choose.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    open(ownOf(input.files ?? [], "Your pictures"));
    input.value = "";
  });
  for (const el of document.querySelectorAll("[data-samples]"))
    el.addEventListener("click", () => live.post({ type: SAMPLES }));
  win.querySelector("[data-keep]")?.addEventListener("click", () => live.post({ type: KEEP }));

  // A picture of the page itself that is dragged also says it carries files.
  let ours = false;
  addEventListener("dragstart", () => {
    ours = true;
  });
  addEventListener("dragend", () => {
    ours = false;
  });
  const carries = (e: DragEvent) => !ours && !!e.dataTransfer?.types.includes("Files");
  /** Entered and not left: over another element of the page the last is left after that. */
  let over = 0;
  const drops = (n: number) => {
    over = Math.max(0, n);
    win.toggleAttribute("data-drops", over > 0);
  };
  addEventListener("dragenter", (e) => {
    if (!carries(e)) return;
    e.preventDefault();
    drops(over + 1);
  });
  addEventListener("dragleave", (e) => carries(e) && drops(over - 1));
  addEventListener("dragover", (e) => {
    if (!carries(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });
  addEventListener("drop", (e) => {
    drops(0);
    if (!carries(e)) return;
    e.preventDefault();
    void picturesIn(droppedOf(e.dataTransfer)).then(open);
  });
}
