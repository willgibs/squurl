// The four steps, one after the other: the picture is saved, filed, stands on its shelf and lies on
// the board. At rest the page shows it all done.
import { scene, to } from "./scenes.ts";

const ROUNDS = 3;
/** Where the pointer waits before it goes to Chrome's menu. */
const AWAY = "translate(-64px, -96px)";

export function runSteps(steps: HTMLElement): void {
  const q = (sel: string) => steps.querySelector(sel) as HTMLElement;
  const [line, tip] = [q(".menu .on"), q(".save .tip")];
  const [first, next] = [...steps.querySelectorAll<HTMLElement>(".sorting")];
  const [fresh, placed] = [q(".new"), q(".placed")];
  const [filed, unfiled] = [q(".with"), q(".without")];
  if (!first || !next) return;
  const [one, two] = [first, next].map((s) => s.querySelector(".one") as HTMLElement);
  const offer = first.querySelector(".sq-sort-offer") as HTMLElement;
  if (!one || !two) return;

  const onShelf = (yes: boolean) => {
    filed.hidden = !yes;
    unfiled.hidden = yes;
  };
  /** What is left to sort, and what is offered: of the first picture or of the next. */
  const sorting = (it: HTMLElement) => {
    for (const s of [first, next])
      for (const part of s.querySelectorAll<HTMLElement>(".count, .offer"))
        part.style.opacity = s === it ? "1" : "0";
  };
  const rest = () => {
    for (const el of [fresh, placed, one, two, tip]) for (const a of el.getAnimations()) a.cancel();
    onShelf(true);
    sorting(first);
    line.classList.add("on");
  };

  async function round(pause: (ms: number) => Promise<void>): Promise<void> {
    const shut = `${-(fresh.offsetWidth + 8)}px`;
    onShelf(false);
    await Promise.all([
      to(fresh, [{}, { opacity: 0 }], 240),
      to(placed, [{}, { opacity: 0 }], 240),
      to(tip, [{}, { transform: AWAY }], 420),
    ]);
    await to(fresh, [{ marginLeft: 0 }, { marginLeft: shut }], 420);
    line.classList.remove("on");
    await pause(500);
    const there = to(tip, [{ transform: AWAY }, { transform: "none" }], 620);
    await pause(430);
    line.classList.add("on");
    await there;
    await pause(700);
    await to(
      offer,
      [{ transform: "none" }, { transform: "scale(.95)" }, { transform: "none" }],
      240,
    );
    // Filed: the next picture comes up at once, with its own collection offered, as in the app.
    sorting(next as HTMLElement);
    await Promise.all([
      to(
        one as HTMLElement,
        [
          { transform: "none", opacity: 1 },
          { transform: "translateY(26px) scale(.9)", opacity: 0 },
        ],
        340,
      ),
      to(
        two as HTMLElement,
        [
          { transform: "translateY(-10px) scale(.98)", opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        420,
      ),
    ]);
    onShelf(true);
    await to(fresh, [{ marginLeft: shut }, { marginLeft: 0 }], 480);
    await to(fresh, [{ opacity: 0 }, { opacity: 1 }], 220);
    await pause(350);
    await to(
      placed,
      [
        { opacity: 0, transform: "translate(14px, 20px) scale(1.05)" },
        { opacity: 1, offset: 0.3 },
        { opacity: 1, transform: "none" },
      ],
      620,
    );
    await pause(4200);
    sorting(first as HTMLElement);
    await Promise.all([
      to(two as HTMLElement, [{ opacity: 1 }, { opacity: 0 }], 300),
      to(
        one as HTMLElement,
        [
          { transform: "none", opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        300,
      ),
    ]);
    await pause(1200);
  }

  scene(steps, async ({ pause }) => {
    // On a phone the panels stand under one another, and no more than one is in view.
    if (matchMedia("(max-width: 767px)").matches) return;
    await pause(1500);
    try {
      for (let n = 0; n < ROUNDS; n++) await round(pause);
    } finally {
      rest();
    }
  });
}
