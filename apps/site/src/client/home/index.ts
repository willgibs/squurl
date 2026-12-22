// The home page's own script, beside the one every page has (shell.ts). The page is whole without
// it: the script makes the app in the first screen live, lets a person ask the search other things,
// and plays each panel's scene while it is looked at.
import { springEasing } from "@squurl/tokens";
import { LIVE_QUERY } from "../protocol.ts";
import { runActivity } from "./activity.ts";
import { runBoard } from "./board.ts";
import { runFinder } from "./finder.ts";
import { runLive } from "./live.ts";
import { quiet, wait, whenLoaded } from "./scenes.ts";
import { runSteps } from "./steps.ts";

const $ = (id: string) => document.getElementById(id) as HTMLElement;

/** The small bar follows once the first screen has gone. */
function follow(bar: HTMLElement, stage: Element): void {
  const move = () => {
    const on = stage.getBoundingClientRect().bottom < 60;
    bar.toggleAttribute("data-on", on);
    bar.inert = !on;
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

/** The app's own spring for the pictures of an empty library (Start.tsx), as the page ends with them. */
const RISE = { stiffness: 120, damping: 22 };

/** The last pictures come up a little, once, each column a breath after another. */
function rise(box: HTMLElement): void {
  if (quiet || box.getBoundingClientRect().top < innerHeight) return;
  const { easing, duration } = springEasing(RISE);
  const held = [...box.children].map((column, i) => {
    const a = column.animate([{ transform: "translateY(40px)" }, { transform: "none" }], {
      duration,
      easing,
      delay: ((i * 3) % 5) * 22,
      fill: "backwards",
    });
    a.pause();
    return a;
  });
  const seen = new IntersectionObserver(
    async (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      // Not before those in view can be drawn, nor much later than that.
      const drawn = [...box.querySelectorAll("img")].filter((i) => i.offsetWidth > 0);
      await Promise.race([Promise.allSettled(drawn.map((i) => i.decode())), wait(1200)]);
      for (const a of held) a.play();
    },
    { threshold: 0.3 },
  );
  seen.observe(box);
}

follow($("follow"), document.querySelector(".stage") as Element);
if (matchMedia(LIVE_QUERY).matches) {
  const live = $("live");
  whenIdle(() => runLive(live));
  for (const button of document.querySelectorAll<HTMLElement>("[data-try]"))
    button.addEventListener("click", () => {
      live.scrollIntoView({ block: "center", behavior: quiet ? "auto" : "smooth" });
      live.querySelector<HTMLElement>(".take")?.click();
    });
}
runFinder($("find"));
runSteps($("steps"));
runBoard($("table"));
runActivity($("kept"));
rise($("rise"));
