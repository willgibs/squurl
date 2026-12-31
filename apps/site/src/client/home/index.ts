// The home page's own script, beside the one every page has (shell.ts). The page is whole without
// it: the script makes the app in the first screen live, lets a person ask the search other things,
// and plays each panel's scene while it is looked at.
import { LIVE_QUERY } from "../protocol.ts";
import { runBoard } from "./board.ts";
import { runFinder } from "./finder.ts";
import { runLive } from "./live.ts";
import { runSaid } from "./said.ts";
import { quiet, whenLoaded } from "./scenes.ts";
import { runSteps } from "./steps.ts";
import { runWall } from "./wall.ts";

const $ = (id: string) => document.getElementById(id) as HTMLElement;

/** The small bar follows once the first screen has gone. Over the dark room it is dark. */
function follow(bar: HTMLElement, stage: Element, room: Element): void {
  const move = () => {
    const on = stage.getBoundingClientRect().bottom < 60;
    bar.toggleAttribute("data-on", on);
    bar.inert = !on;
    const { top, bottom } = room.getBoundingClientRect();
    if (top < 36 && bottom > 36) bar.dataset.scheme = "dark";
    else delete bar.dataset.scheme;
  };
  addEventListener("scroll", move, { passive: true });
  move();
}

/** The live app waits until the page has loaded and the browser has nothing better to do. */
function whenIdle(run: () => void): void {
  const idle = () => {
    if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 2000 });
    else setTimeout(run, 200);
  };
  whenLoaded(idle);
}

follow($("follow"), document.querySelector(".stage") as Element, $("wall"));
const everything = runWall($("wall"));
if (matchMedia(LIVE_QUERY).matches) {
  const live = $("live");
  whenIdle(() => runLive(live, everything));
  for (const button of document.querySelectorAll<HTMLElement>("[data-try]"))
    button.addEventListener("click", () => {
      live.scrollIntoView({ block: "center", behavior: quiet ? "auto" : "smooth" });
      live.querySelector<HTMLElement>(".take")?.click();
    });
}
runFinder($("find"));
runSteps($("steps"));
runBoard($("table"));
runSaid($("said"));
