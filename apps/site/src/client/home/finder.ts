// Finding: three ways to ask, one sheet of answers. The three take turns twice round and then rest;
// a press takes it over for good. A picture two answers share glides to its new place.
import { quiet, scene, wait, whenLoaded } from "./scenes.ts";

type Way = "color" | "word" | "like";
interface Answer {
  /** "9 items", of which `files` are the first. */
  count: string;
  files: string[];
}
interface Answers {
  color: Record<string, Answer>;
  word: Answer;
  like: Answer;
}

const NEXT: Record<Way, Way> = { color: "word", word: "like", like: "color" };
const ORDER: Record<Way, string> = {
  color: "Closest color first",
  word: "Best match first",
  like: "Most alike first",
};
const TURN_MS = 6500;
const COLUMNS = 3;
const GAP = 10;

export function runFinder(section: HTMLElement): void {
  const read = <T>(name: string) => JSON.parse(section.dataset[name] ?? "null") as T;
  const answers = read<Answers>("answers");
  const ratios = read<Record<string, number>>("ratios");
  const satin = read<Record<Way, string>>("satin");
  const start = section.dataset.start ?? "";

  const $ = (id: string) => section.querySelector(`#${id}`) as HTMLElement;
  const [panel, grid, tint, heard] = [$("finder"), $("grid"), $("satin"), $("heard")];
  const [count, order] = [$("count"), $("order")];
  const ways = [...section.querySelectorAll<HTMLElement>("[data-way]:not(#finder)")];
  const asks = [...section.querySelectorAll<HTMLElement>("[data-ask]")];
  const swatches = [...section.querySelectorAll<HTMLElement>(".sq-swatch-button")];
  const colorOf = (swatch: Element) => swatch.getAttribute("aria-label")?.toLowerCase() ?? "";
  const chip = section.querySelector<HTMLElement>("[data-ask=color] .sq-shell-search-chip");
  const words = chip?.querySelector(".sq-shell-tag-token-text");
  const dot = chip?.querySelector<HTMLElement>(".sq-shell-search-chip-swatch");
  section.style.setProperty("--turn", `${TURN_MS}ms`);

  let way: Way = "color";
  let color = start;
  let taken = false;

  // The first answer is on the page already; its pictures are taken over where they stand.
  const figures = new Map<string, HTMLElement>();
  for (const f of grid.querySelectorAll<HTMLElement>("figure"))
    figures.set(f.dataset.file ?? "", f);
  grid.replaceChildren(...figures.values());
  grid.dataset.placed = "";

  const figureOf = (file: string): HTMLElement => {
    const known = figures.get(file);
    if (known) return known;
    const made = document.createElement("figure");
    const img = new Image();
    img.alt = "";
    img.src = `/samples/small/${file}.webp`;
    made.dataset.out = "";
    made.append(img);
    grid.append(made);
    figures.set(file, made);
    return made;
  };

  /** Each picture under the shortest column, as the app's grid sets them. */
  function show(files: readonly string[], instant: boolean): void {
    const width = (grid.clientWidth - GAP * (COLUMNS - 1)) / COLUMNS;
    const tall = Array.from({ length: COLUMNS }, () => 0);
    const seen = new Set<string>();
    for (const file of files) {
      const column = tall.indexOf(Math.min(...tall));
      const y = tall[column] as number;
      if (y > grid.clientHeight) break;
      const height = width * (ratios[file] ?? 1);
      const figure = figureOf(file);
      const fresh = "out" in figure.dataset;
      const at = `translate(${column * (width + GAP)}px, ${y}px)`;
      figure.style.width = `${width}px`;
      figure.style.height = `${height}px`;
      if (fresh || instant) {
        // It appears in its place, and does not travel there from the last one it had.
        figure.style.transition = "none";
        figure.style.transform = fresh && !instant ? `${at} scale(.97)` : at;
        figure.getBoundingClientRect();
        figure.style.transition = "";
      }
      figure.style.transform = at;
      delete figure.dataset.out;
      tall[column] = y + height + GAP;
      seen.add(file);
    }
    for (const [file, figure] of figures) if (!seen.has(file)) figure.dataset.out = "";
  }

  function paint(instant = false): void {
    // The satin takes on the color looked for, or the color of what was found.
    const looked = color === start ? satin.color : color;
    tint.style.setProperty("--tint", way === "color" ? looked : satin[way]);
    for (const b of ways) b.setAttribute("aria-pressed", String(b.dataset.way === way));
    for (const a of asks) a.hidden = a.dataset.ask !== way;
    panel.dataset.way = way;
    const answer = way === "color" ? answers.color[color] : answers[way];
    if (!answer) return;
    if (way === "color") {
      for (const s of swatches) s.setAttribute("aria-pressed", String(colorOf(s) === color));
      const code = color.slice(1).toUpperCase();
      if (words) words.textContent = (words.textContent ?? "").replace(/\S+$/, code);
      if (dot) dot.style.background = color;
    }
    count.textContent = answer.count;
    order.textContent = ORDER[way];
    if (taken) heard.textContent = `${answer.count}. ${ORDER[way]}.`;
    show(answer.files, instant);
  }

  const press = (then: () => void) => () => {
    taken = true;
    delete section.dataset.running;
    then();
    paint();
  };
  for (const b of ways)
    b.addEventListener(
      "click",
      press(() => {
        way = b.dataset.way as Way;
      }),
    );
  for (const s of swatches)
    s.addEventListener(
      "click",
      press(() => {
        color = colorOf(s);
      }),
    );
  paint(true);
  addEventListener("resize", () => paint(true), { passive: true });

  // What the other answers show is fetched once the section comes near, so that no turn waits, but
  // never beside what the first screen needs.
  const near = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      near.disconnect();
      for (const img of section.querySelectorAll("img")) img.loading = "eager";
      for (const { files } of [answers.word, answers.like])
        for (const file of files.slice(0, 9)) new Image().src = `/samples/small/${file}.webp`;
    },
    { rootMargin: "400px" },
  );
  whenLoaded(() => near.observe(section));

  if (quiet) return;
  scene(panel, async ({ mine }) => {
    const on = () => mine() && !taken;
    if (!on()) return;
    if (way !== "color" || color !== start) {
      [way, color] = ["color", start];
      paint();
    }
    section.dataset.running = "";
    for (let turn = 5; turn >= 0; turn--) {
      await wait(TURN_MS);
      if (!on()) break;
      way = NEXT[way];
      if (turn === 0) delete section.dataset.running;
      paint();
    }
    if (!taken) delete section.dataset.running;
  });
}
