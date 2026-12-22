// Activity: the person takes back one change. The row is the app's, as it was and as it is undone;
// both are on the page, and one of them shows.
import { scene, to } from "./scenes.ts";

export function runActivity(plate: HTMLElement): void {
  const [row, undone] = [...plate.querySelectorAll<HTMLElement>(".sq-activity-row")];
  const button = row?.querySelector(".sq-activity-undo");
  const tip = plate.querySelector(".tip") as HTMLElement;
  if (!row || !undone || !button) return;
  const show = (yes: boolean) => {
    row.hidden = yes;
    undone.hidden = !yes;
  };
  const leave = () => {
    tip.style.opacity = "0";
    row.removeAttribute("data-near");
  };
  scene(
    plate,
    async ({ pause }) => {
      try {
        for (let n = 0; n < 2; n++) {
          show(false);
          await pause(1200);
          row.setAttribute("data-near", "");
          const from = (tip.parentElement as HTMLElement).getBoundingClientRect();
          const box = button.getBoundingClientRect();
          const x = box.x - from.x + box.width * 0.55;
          const y = box.y - from.y + box.height * 0.5;
          tip.style.opacity = "1";
          await to(
            tip,
            [
              { transform: `translate(${x - 170}px, ${y + 80}px)` },
              { transform: `translate(${x}px, ${y}px)` },
            ],
            720,
          );
          await pause(650);
          button.animate([{ scale: 1 }, { scale: 0.95 }, { scale: 1 }], { duration: 180 });
          await pause(170);
          show(true);
          await pause(900);
          leave();
          await pause(5200);
        }
      } finally {
        leave();
      }
    },
    () => show(false),
  );
}
