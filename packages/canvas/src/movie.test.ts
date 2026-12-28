import { describe, expect, it } from "vitest";
import { filmOf, looksIn, sceneNodes } from "./film.ts";
import { squareCorners } from "./framing.ts";
import { type Box, containsBox, type Size, visible } from "./geometry.ts";
import { BoardDoc, type BoardItem, type BoardNode } from "./model.ts";
import { MOVIE_RATE, Movie, type MoviePace } from "./movie.ts";
import { iid, item, nid, thing, words } from "./testing/gen.ts";

const WIDE = { w: 1920, h: 1080 };
const SQUARE = { w: 1080, h: 1080 };
const TALL = { w: 1080, h: 1920 };

const frame = (id: string, x: number, y: number, w = 1280, h = 720): BoardNode =>
  thing(id, { x, y, w, h, frame: { title: id } });
const picture = (id: string, x: number, y: number, w = 200, h = 150): BoardNode =>
  thing(id, { x, y, w, h, item: { itemId: iid(`i-${id}`) } });
const text = (id: string, x: number, y: number, letters: number): BoardNode =>
  thing(id, { x, y, w: 300, h: 40, text: words("a".repeat(letters)) });

function movie(
  nodes: BoardNode[],
  o: { size?: Size; pace?: MoviePace; loops?: Record<string, number> } = {},
) {
  const { size = WIDE, pace = "calm", loops = {} } = o;
  const items: BoardItem[] = nodes.flatMap((n) => {
    if (!n.item) return [];
    const one = item(`i-${n.id}`);
    return [loops[n.id] ? { ...one, kind: "video" as const } : one];
  });
  const doc = BoardDoc.of(nodes, items);
  const made = new Movie(doc, { size, pace, loopOf: (i) => loops[i.id.slice(2)] });
  return { movie: made, doc, film: filmOf(made) };
}
/** How long the camera rests at each place, in seconds. */
const rests = ({ movie: m }: ReturnType<typeof movie>) =>
  m.legs.filter((l) => !l.way).map((l) => l.frames / MOVIE_RATE);

describe("how long a movie rests", () => {
  const [a, b] = [frame("a", 0, 0), frame("b", 1500, 0)];

  it("is three seconds where there is little to see, and half of that when it is quick", () => {
    const nodes = [a, picture("p", 100, 100), b, picture("q", 1600, 100)];
    expect(rests(movie(nodes))).toEqual([3, 3]);
    expect(rests(movie(nodes, { pace: "quick" }))).toEqual([1.5, 1.5]);
  });

  it("is longer with more to look at or to read, up to a limit", () => {
    const five = [0, 1, 2, 3, 4].map((i) => picture(`p${i}`, 20 + i * 220, 100));
    const [many = 0] = rests(movie([a, ...five]));
    expect(many).toBeCloseTo(3 + 4 * 0.4, 1);
    const [read = 0] = rests(movie([a, text("t", 20, 20, 54)]));
    expect(read).toBeCloseTo(6, 1);
    expect(rests(movie([a, text("t", 20, 20, 5000)]))).toEqual([8]);
  });

  it("is once through what plays there, up to a limit, and never less than for a picture", () => {
    const nodes = [a, picture("p", 100, 100)];
    expect(rests(movie(nodes, { loops: { p: 6.5 } }))).toEqual([6.5]);
    expect(rests(movie(nodes, { loops: { p: 90 } }))).toEqual([12]);
    expect(rests(movie(nodes, { loops: { p: 90 }, pace: "quick" }))).toEqual([6]);
    expect(rests(movie(nodes, { loops: { p: 0.4 } }))).toEqual([3]);
  });

  it("is two seconds for the whole of a long frame, and more at each step along it", () => {
    const long = frame("long", 0, 0, 6000, 700);
    const row = Array.from({ length: 9 }, (_, i) => picture(`p${i}`, 60 + i * 660, 100, 560, 420));
    const [whole, ...steps] = rests(movie([long, ...row]));
    expect(whole).toBe(2);
    expect(steps.length).toBeGreaterThan(2);
    for (const step of steps) expect(step).toBeGreaterThanOrEqual(2.5);
  });
});

describe("a movie", () => {
  it("of nothing has no frames, and of one stop is that stop", () => {
    expect(movie([]).movie.frames).toBe(0);
    expect(movie([frame("a", 0, 0)]).movie.frames).toBe(0);
    const one = movie([frame("a", 0, 0), picture("p", 10, 10)]).movie;
    expect(one.legs.length).toBe(1);
    expect(one.seconds).toBe(3);
  });

  it("begins and ends at rest, and its stretches follow on each other", () => {
    const nodes = [0, 1, 2].flatMap((i) => [
      frame(`f${i}`, i * 1500, 0),
      picture(`p${i}`, i * 1500 + 50, 50),
    ]);
    const { movie: m } = movie(nodes);
    expect(m.legs.at(0)?.way).toBeNull();
    expect(m.legs.at(-1)?.way).toBeNull();
    let first = 0;
    for (const leg of m.legs) {
      expect(leg.first).toBe(first);
      first += leg.frames;
    }
    expect(m.frames).toBe(first);
    // No frame of a way is the rest before or after it once more.
    for (const leg of m.legs.filter((l) => l.way)) {
      const { view } = m.look(leg.first);
      expect(view).not.toEqual(m.look(leg.first - 1).view);
      expect(m.look(leg.first + leg.frames - 1).view).not.toEqual(
        m.look(leg.first + leg.frames).view,
      );
    }
  });

  it("of three hundred stops is far past what can be made, and is worked out all the same", () => {
    const nodes = Array.from({ length: 300 }, (_, i) => {
      const [x, y] = [(i % 20) * 1500, Math.floor(i / 20) * 900];
      return [frame(`f${i}`, x, y), picture(`p${i}`, x + 50, y + 50)];
    }).flat();
    const { movie: m } = movie(nodes);
    expect(m.places.length).toBe(300);
    expect(m.seconds).toBeGreaterThan(900);
  });

  it("plays twelve at once at most, and what plays goes on from one stretch to the next", () => {
    const f = frame("f", 0, 0);
    const all = Array.from({ length: 16 }, (_, i) =>
      picture(`p${i}`, 10 + (i % 8) * 150, 10 + Math.floor(i / 8) * 200, 100 + i, 100),
    );
    const next = [frame("g", 1500, 0), picture("q", 1600, 100)];
    const loops = Object.fromEntries(all.map((n) => [n.id, 4]));
    const { movie: m } = movie([f, ...all, ...next], { loops });
    expect(m.legs[0]?.plays.length).toBe(12);
    // The smallest four stand.
    for (const i of [0, 1, 2, 3]) expect(m.legs[0]?.plays).not.toContain(`p${i}`);
    const [rest, way] = m.begins();
    expect(way?.get(all[15]?.id as never)).toBe(rest?.get(all[15]?.id as never));
  });
});

describe("the pieces of a movie", () => {
  const nodes = [
    frame("a", 0, 0),
    picture("p1", 40, 40, 500, 375),
    picture("p2", 700, 200, 480, 360),
    frame("b", 1500, 100),
    picture("p3", 1500, 100, 1280, 720),
    text("t", 1600, 700, 30),
    frame("long", 0, 1100, 5200, 700),
    ...Array.from({ length: 8 }, (_, i) => picture(`l${i}`, 60 + i * 640, 1160, 560, 420)),
    picture("loose", 1310, 300, 160, 120),
  ];
  const cases = [WIDE, SQUARE, TALL].map((size) => ({ size, ...movie(nodes, { size }) }));

  it("show nothing that lies on no frame, not even on the way past it", () => {
    for (const { movie: m, doc } of cases) {
      expect(doc.get(nid("loose"))).toBeTruthy();
      const passed = m.legs.some((leg) =>
        looksIn(m, leg).some(
          ({ view, closed }) =>
            closed < 1 && overlap({ x: 1310, y: 300, w: 160, h: 120 }, visible(view, m.size)),
        ),
      );
      expect(passed).toBe(true);
      const scenes = ["board" as const, ...m.places.keys()];
      const seen = new Set(scenes.flatMap((s) => sceneNodes(m, s).map((n) => n.id)));
      expect(seen.has(nid("loose"))).toBe(false);
      expect(seen.has(nid("p1"))).toBe(true);
    }
    // Without frames there is no such thing.
    const free = movie([picture("one", 0, 0), picture("two", 900, 0)]);
    expect(sceneNodes(free.movie, "board").map((n) => n.id)).toEqual(["one", "two"]);
  });

  it("come in the order they are seen", () => {
    for (const { film } of cases) {
      const firsts = film.pieces.map((p) => p.frames[0]);
      expect(firsts).toEqual([...firsts].sort((a, b) => a - b));
    }
  });

  it("are there for everything that is seen, in every frame", () => {
    for (const { size, movie: m, film } of cases) {
      for (const [i, leg] of m.legs.entries()) {
        const layers = film.legs[i];
        const looks = looksIn(m, leg);
        for (const [k, look] of looks.entries()) {
          const at = leg.first + k;
          const layer = look.closed < 1 ? layers?.under : layers?.over[0];
          expect(layer).toBeTruthy();
          const boxes = (layer?.pieces ?? []).flatMap((p) => {
            const piece = film.pieces[p];
            if (!piece || piece.frames[0] > at || piece.frames[1] < at) return [];
            const { zoom, x, y } = piece.view;
            return [{ x: -x / zoom, y: -y / zoom, w: piece.width / zoom, h: piece.height / zoom }];
          });
          const seen = visible(look.view, size);
          for (const n of m.doc.nodes.values()) {
            const part = overlap(n, seen);
            if (part && (look.closed < 1 || look.over === null) && !n.frame)
              expect(isCovered(part, boxes), `${n.id} in frame ${at} of ${size.w}`).toBe(true);
          }
        }
      }
    }
  });

  it("are few at any moment, however far the way goes", () => {
    for (const { film, movie: m } of cases)
      for (let at = 0; at < m.frames; at += 5) {
        const now = film.pieces.filter((p) => p.frames[0] <= at && p.frames[1] >= at);
        const pixels = now.reduce((sum, p) => sum + p.width * p.height, 0);
        expect(pixels).toBeLessThan(24 * 1280 * 1280);
      }
  });

  it("are as sharp as the picture where it rests", () => {
    for (const { film, movie: m } of cases)
      for (const [i, leg] of m.legs.entries()) {
        if (leg.way) continue;
        const layer = film.legs[i]?.over[0] ?? film.legs[i]?.under;
        const sharpest = film.pieces[layer?.pieces.at(-1) ?? -1];
        expect(sharpest?.view).toEqual(m.places[leg.to]?.view);
      }
  });
});

describe("a corner that reaches the corner of the page", () => {
  const page = { x: 100, y: 50, w: 1280, h: 720 };

  it("is square, and the others stay round", () => {
    expect(squareCorners(page, page)).toEqual(["tl", "tr", "br", "bl"]);
    expect(squareCorners(page, { ...page, h: 300 })).toEqual(["tl", "tr"]);
    expect(squareCorners(page, { x: 1000, y: 500, w: 400, h: 400 })).toEqual(["br"]);
    expect(squareCorners(page, { ...page, x: 100.3 })).toContain("tl");
  });

  it("is round where it only comes near, or lies along an edge", () => {
    expect(squareCorners(page, { x: 102, y: 52, w: 300, h: 200 })).toEqual([]);
    expect(squareCorners(page, { x: 100, y: 200, w: 300, h: 200 })).toEqual([]);
    expect(squareCorners(page, { x: 0, y: 0, w: 90, h: 40 })).toEqual([]);
  });

  it("is so in the movie at the stop, and not on the board as it goes by", () => {
    const f = frame("f", 0, 0);
    const next = [frame("g", 1500, 0), picture("q", 1600, 100)];
    const { film } = movie([f, picture("p", 0, 0, 1280, 720), ...next], { loops: { p: 4 } });
    expect(film.legs[0]?.over[0]?.players[0]?.corners).toEqual([0, 0, 0, 0]);
    expect(film.legs[1]?.under?.players[0]?.corners).toEqual([10, 10, 10, 10]);
  });
});

function overlap(a: Box, b: Box): Box | null {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const [w, h] = [Math.min(a.x + a.w, b.x + b.w) - x, Math.min(a.y + a.h, b.y + b.h) - y];
  return w > 0.01 && h > 0.01 ? { x, y, w, h } : null;
}
/** Whether these boxes together lie over all of it: looked at in a net of points. */
function isCovered(part: Box, boxes: readonly Box[]): boolean {
  if (boxes.some((b) => containsBox(b, part))) return true;
  for (let i = 0; i <= 12; i++)
    for (let k = 0; k <= 12; k++) {
      const [x, y] = [part.x + (part.w * i) / 12, part.y + (part.h * k) / 12];
      const near = 1e-6;
      const inside = (b: Box) =>
        x >= b.x - near && x <= b.x + b.w + near && y >= b.y - near && y <= b.y + b.h + near;
      if (!boxes.some(inside)) return false;
    }
  return true;
}
