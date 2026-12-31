// The board: its last picture is put in its place, once each time the board comes into view. The
// board is the app's own, drawn while the page was built with that picture chosen; here its ring,
// its handles and its size follow it, and the guides and gap marks are drawn where the app draws
// them, from the same boxes.
import { quiet, scene, wait } from "./scenes.ts";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Point {
  x: number;
  y: number;
}

/** How far from its place it is picked up. */
const OFF = { x: 66, y: 44 };
/** The ring stands this far off a picture, with this radius (canvas overlay.ts). */
const RING = { off: 3, round: 11 };

const move = (p: Point) => `translate(${p.x}px, ${p.y}px)`;
const px = (el: Element, name: "width" | "height") => Number.parseFloat(getComputedStyle(el)[name]);
const placeOf = (el: Element) => new DOMMatrixReadOnly(getComputedStyle(el).transform);

export function runBoard(panel: HTMLElement): void {
  if (quiet) return;
  const q = (sel: string) => panel.querySelector(sel) as HTMLElement;
  const [board, bar, over, tip] = [
    q(".sq-board"),
    q(".sq-board-bar"),
    q(".sq-board__overlay"),
    q(".tip"),
  ];
  const view = placeOf(q(".sq-board__world"));
  /** A node's box as it is seen, in the board's own frame. */
  const boxOf = (node: Element): Box => {
    const { e, f } = placeOf(node);
    return {
      x: view.e + e * view.a,
      y: view.f + f * view.a,
      w: px(node, "width") * view.a,
      h: px(node, "height") * view.a,
    };
  };
  const nodes = [...panel.querySelectorAll<HTMLElement>(".sq-node")];
  const moved = q(".sq-node[aria-selected='true']");
  const home = boxOf(moved);
  const line = (name: string) => over.querySelector(`.sq-board__${name}`) as SVGPathElement;
  const pill = q(".sq-board__size");
  const handles = [...over.querySelectorAll<HTMLElement>(".sq-board__handle:not([hidden])")].map(
    (el) => ({ el, at: { x: placeOf(el).e, y: placeOf(el).f } }),
  );
  const pillAt = placeOf(pill);

  let at = { x: 0, y: 0 };
  let chosen = true;
  const ring = (b: Box): string => {
    const { off: o, round: r } = RING;
    const arc = (x: number, y: number) => `a${r} ${r} 0 0 1 ${x} ${y}`;
    const [across, down] = [b.w + 2 * (o - r), b.h + 2 * (o - r)];
    return `M${b.x - o + r} ${b.y - o}h${across}${arc(r, r)}v${down}${arc(-r, r)}h${-across}${arc(-r, -r)}v${-down}${arc(r, -r)}z`;
  };
  const place = placeOf(moved);
  function draw(): void {
    moved.style.transform = move({ x: place.e + at.x / view.a, y: place.f + at.y / view.a });
    line("ring").setAttribute(
      "d",
      chosen ? ring({ ...home, x: home.x + at.x, y: home.y + at.y }) : "",
    );
    for (const h of handles) h.el.style.transform = move({ x: h.at.x + at.x, y: h.at.y + at.y });
    pill.style.transform = move({ x: pillAt.e + at.x, y: pillAt.f + at.y });
  }
  const choose = (yes: boolean) => {
    chosen = yes;
    moved.setAttribute("aria-selected", String(yes));
    board.dataset.selected = yes ? "1" : "0";
    bar.toggleAttribute("data-open", yes);
  };
  const lift = (yes: boolean) => {
    board.toggleAttribute("data-moves", yes);
    moved.toggleAttribute("data-lifted", yes);
  };
  const grips = (shown: boolean) => {
    for (const { el } of handles) el.hidden = !shown;
    pill.hidden = !shown;
  };
  /** The row it stands in, from the left: the edges at their foot, and the gaps between them. */
  const row = nodes
    .map(boxOf)
    .filter((b) => Math.abs(b.y - home.y) < 1)
    .sort((a, b) => a.x - b.x);
  function guides(shown: boolean): void {
    const own = row.findIndex((b) => b.x === home.x);
    const [from, end] = [row[Math.max(0, own - 2)], row[Math.min(row.length - 1, own + 1)]];
    if (!shown || !from || !end) {
      for (const name of ["guide", "gap"]) line(name).setAttribute("d", "");
      return;
    }
    const foot = Math.round(home.y + home.h) + 0.5;
    line("guide").setAttribute("d", `M${from.x - 8} ${foot}H${end.x + end.w + 8}`);
    const gaps = row.slice(1).map((b, i) => {
      const a = row[i] as Box;
      const [x1, x2] = [a.x + a.w, b.x];
      const y = Math.round(home.y + Math.min(a.h, b.h) / 2) + 0.5;
      return `M${x1} ${y}H${x2}M${x1 + 0.5} ${y - 4}v9M${x2 - 0.5} ${y - 4}v9`;
    });
    line("gap").setAttribute("d", gaps.join(""));
  }

  // The hand is the page's: it stands in the panel, not on the board.
  const host = q(".sq-board-host");
  const held = () => ({
    x: host.offsetLeft + home.x + at.x + home.w * 0.6,
    y: home.y + at.y + home.h * 0.66,
  });
  const point = (p: Point) => {
    tip.style.transform = move(p);
  };
  const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
  const glide = (ms: number, step: (k: number) => void) =>
    new Promise<void>((done) => {
      const began = performance.now();
      const frame = (now: number) => {
        const k = Math.min(1, Math.max(0, (now - began) / ms));
        step(ease(k));
        if (k < 1) requestAnimationFrame(frame);
        else done();
      };
      requestAnimationFrame(frame);
    });

  let played = false;
  scene(
    panel,
    async () => {
      if (played) return;
      played = true;
      at = { ...OFF };
      choose(false);
      grips(false);
      draw();
      const end = held();
      const start = { x: end.x + 40, y: end.y + 96 };
      point(start);
      await wait(700);
      tip.style.opacity = "1";
      await glide(600, (k) =>
        point({ x: start.x + (end.x - start.x) * k, y: start.y + (end.y - start.y) * k }),
      );
      await wait(140);
      choose(true);
      lift(true);
      draw();
      await wait(200);
      await glide(1000, (k) => {
        at = { x: OFF.x * (1 - k), y: OFF.y * (1 - k) };
        draw();
        point(held());
      });
      guides(true);
      await wait(1300);
      guides(false);
      lift(false);
      grips(true);
      await wait(1400);
      tip.style.opacity = "0";
    },
    {
      gone() {
        played = false;
      },
    },
  );
}
