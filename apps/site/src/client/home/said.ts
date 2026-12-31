// Agents: the page goes from picture to picture on the board, and beside it stands what an agent
// reads of the one in the middle. The page is built with the first of them.
import { scene } from "./scenes.ts";

/** How long one is looked at. */
const LOOK = 3600;

export function runSaid(box: HTMLElement): void {
  const lies = box.querySelector(".lies") as HTMLElement;
  const at = JSON.parse(lies.dataset.at as string) as [x: number, y: number][];
  const reads = [...box.querySelectorAll(".read")];
  const go = (to: number) => {
    const [x, y] = at[to] as [number, number];
    lies.style.setProperty("--x", String(x));
    lies.style.setProperty("--y", String(y));
    for (const node of lies.querySelectorAll("[data-heard]"))
      node.toggleAttribute("data-now", node.getAttribute("data-heard") === String(to));
    for (const [i, read] of reads.entries()) read.toggleAttribute("data-on", i === to);
  };
  scene(
    box,
    async ({ pause }) => {
      go(0);
      for (let n = 1; n <= 2 * at.length; n++) {
        await pause(LOOK);
        go(n % at.length);
      }
    },
    { gone: () => go(0) },
  );
}
