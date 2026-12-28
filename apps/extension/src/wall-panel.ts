// The panel's side of Choose Pictures…: it asks the worker for the page's pictures, shows them in a
// frame of its own and hands over what is chosen. Loaded on that press, not with the panel.
import { readSession, SESSION } from "./last-save.ts";
import type { PagePictures } from "./page-pictures.ts";
import { tally, whyFailed } from "./popup-view.ts";
import type { Chosen } from "./request.ts";
import type { FromWall, ToWall } from "./wall-messages.ts";

type Answer = (PagePictures & { page: object; title?: string }) | undefined;

const BACK = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m14.5 6-6 6 6 6" /></svg>`;

const look = (scroll: boolean): Promise<Answer> =>
  chrome.runtime.sendMessage({ type: "pictures", scroll }).catch(() => undefined);

/**
 * How high the frame can be: the browser lets the panel be 600 high and end above the foot of the
 * screen. More would push the wall's own bar out of sight.
 */
function room(): number {
  const { availHeight, availTop = 0 } = screen as Screen & { availTop?: number };
  const header = document.querySelector<HTMLElement>(".hd")?.offsetHeight ?? 0;
  return Math.max(150, Math.min(600, availTop + availHeight - screenY - 16) - header);
}

/**
 * Shows the wall of the page the panel is over. `asked` is the permission as the press asked for it,
 * and `ask` asks again, inside another press.
 */
export async function openWall(
  asked: Promise<boolean>,
  ask: () => Promise<boolean>,
  keys: boolean,
): Promise<void> {
  if (document.querySelector(".wall-frame") !== null) return;
  const frame = document.createElement("iframe");
  // The pictures come from the page's own servers. In such a frame the browser sends none of its
  // cookies with them, and one that comes back stays with this frame, out of reach of every page;
  // wall/main.ts loads nothing where that is not so.
  frame.setAttribute("credentialless", "");
  frame.className = "wall-frame";
  frame.title = "Pictures on this page";
  frame.src = "/wall.html";
  frame.hidden = true;

  const ends = new AbortController();
  const { signal } = ends;
  const tell = (message: ToWall) => frame.contentWindow?.postMessage(message, location.origin);

  const back = document.createElement("button");
  back.type = "button";
  back.className = "back";
  back.ariaLabel = "Back";
  back.innerHTML = BACK;
  back.append("Choose Pictures");
  const close = () => {
    ends.abort();
    frame.remove();
    back.remove();
    document.body.classList.remove("wall");
    document.getElementById("pictures")?.focus();
  };
  back.addEventListener("click", close);

  let answer: Answer;
  /** The save this wall has sent, from its press on. */
  let sent: { at: number; of: number } | undefined;

  const follow = async () => {
    const { last } = readSession(await chrome.storage.session.get(SESSION.last));
    if (last?.chosen === undefined) return;
    const saving = last.phase === "saving";
    const own = sent !== undefined && last.at >= sent.at && last.chosen.marks.length === sent.of;
    // One that was begun before this wall was opened only keeps the next from being sent.
    if (!own) {
      tell({ going: { marks: "", saving, says: "", why: [] } });
      return;
    }
    const { marks, again } = last.chosen;
    const why = again.map((one) => whyFailed(one.reason));
    tell({
      going: { marks, saving, says: saving ? "" : tally(marks, last.after?.place?.name), why },
    });
  };

  const show = async (scrolled: boolean) => {
    const next = await look(scrolled);
    if (signal.aborted) return;
    answer = next ?? answer;
    if (answer === undefined) tell({ refused: true });
    else {
      const { pictures, beyond, streams, more } = answer;
      tell({ show: { pictures, beyond, streams, more }, scrolled, keys: false });
    }
    await follow();
  };

  const ready = new Promise<void>((done) => {
    addEventListener(
      "message",
      (event: MessageEvent<FromWall>) => {
        if (event.source !== frame.contentWindow || event.origin !== location.origin) return;
        const said = event.data;
        if ("ready" in said) done();
        else if ("height" in said) frame.style.height = `${Math.min(said.height, room())}px`;
        else if ("back" in said) close();
        else if ("stop" in said) void chrome.runtime.sendMessage({ type: "stop" });
        else if ("scroll" in said) {
          // The press was in the frame, and counts here as well.
          void ask()
            .catch(() => false)
            .then(() => show(true));
        } else if ("save" in said && answer !== undefined) {
          const { pictures, page, title } = answer;
          const chosen: Chosen[] = said.save.flatMap((index) => {
            const one = pictures[index];
            if (one === undefined) return [];
            const { kind, address, maker } = one;
            return [{ kind, address, ...(maker !== undefined && { maker }) }];
          });
          sent = { at: Date.now(), of: chosen.length };
          void chrome.runtime.sendMessage({ type: "take", pictures: chosen, page, title });
        }
      },
      { signal },
    );
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    },
    { signal, capture: true },
  );
  chrome.storage.session.onChanged.addListener(follow);
  signal.addEventListener("abort", () => chrome.storage.session.onChanged.removeListener(follow));

  document.body.append(frame);
  const [first] = await Promise.all([asked.then(() => look(false)), ready]);
  answer = first;
  // The panel changes once, when there is something to see.
  document.querySelector(".hd")?.prepend(back);
  document.body.classList.add("wall");
  frame.hidden = false;
  if (first === undefined) tell({ refused: true });
  else {
    const { pictures, beyond, streams, more } = first;
    tell({ show: { pictures, beyond, streams, more }, scrolled: false, keys });
  }
  frame.focus();
  await follow();
}
