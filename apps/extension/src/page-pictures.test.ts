// What a page wrote, made into pictures: each once, at its largest, without the small ones.
import { describe, expect, test } from "vitest";
import { picturesInPage, type Written } from "./in-page-pictures.ts";
import { MOST_PICTURES, picturesOf, readGround, readSet, sameness } from "./page-pictures.ts";

const BASE = "https://journal.example.org/spring/";
const at = (path: string) => new URL(path, BASE).href;
const thing = (over: Partial<Written>): Written => ({
  kind: "img",
  base: BASE,
  now: "",
  later: [],
  plain: [],
  sets: [],
  css: "",
  poster: "",
  size: [0, 0],
  said: [0, 0],
  box: [0, 0],
  name: "",
  ...over,
});
const loaded = (path: string, size: [number, number], over: Partial<Written> = {}) =>
  thing({ now: at(path), plain: [path], size, box: [300, 200], ...over });
const of = (...things: unknown[]) => picturesOf({ things, tall: false });
const addresses = (...things: unknown[]) => of(...things).pictures.map((one) => one.address);

describe("the largest the page offers", () => {
  test("of a srcset by width, and the wall shows a lighter one", () => {
    const [one] = of(
      loaded("harbor-800.jpg", [400, 300], {
        sets: ["harbor-400.jpg 400w, harbor-800.jpg 800w,\n harbor-2400.jpg 2400w"],
        name: "Harbor at dusk",
      }),
    ).pictures;
    expect(one).toEqual({
      kind: "image",
      address: at("harbor-2400.jpg"),
      shown: at("harbor-800.jpg"),
      width: 2400,
      height: 1800,
      shape: 4 / 3,
      name: "Harbor at dusk",
    });
  });

  test("by density, from a set that comes before the plain address", () => {
    const [one] = of(loaded("a.jpg", [600, 400], { sets: ["a.jpg, a@2x.jpg 2x"] })).pictures;
    expect(one).toMatchObject({ address: at("a@2x.jpg"), width: 1200, height: 800 });
  });

  test("of equals the one the page prefers", () => {
    const sets = ["a.avif 1200w", "a.webp 1200w", "a.jpg 1200w"];
    expect(addresses(loaded("a.avif", [600, 400], { sets }))).toEqual([at("a.avif")]);
  });

  test("an address with a comma in it stays whole", () => {
    expect(readSet("/w_300,h_200/a.jpg 300w, /w_600,h_400/a.jpg 600w,b.jpg, c.jpg 1.5x")).toEqual([
      { raw: "/w_300,h_200/a.jpg", by: 300, unit: "w" },
      { raw: "/w_600,h_400/a.jpg", by: 600, unit: "w" },
      { raw: "b.jpg", by: 1, unit: "x" },
      { raw: "c.jpg", by: 1.5, unit: "x" },
    ]);
    expect(readSet(",,, ")).toEqual([]);
  });

  test("of a background, also where it is a set or one of several", () => {
    expect(readGround('linear-gradient(red, blue), url("https://a.example/x\\"y.jpg")')).toEqual([
      [{ raw: 'https://a.example/x"y.jpg', by: 1 }],
    ]);
    const css =
      'image-set(url("https://a.example/s.jpg") 1dppx, url("https://a.example/l.jpg") 2dppx), url("https://a.example/z.jpg")';
    expect(readGround(css).map((layer) => layer.map((one) => one.by))).toEqual([[1, 2], [1]]);
    expect(
      of(thing({ kind: "ground", css, box: [900, 300] })).pictures.map(({ address, shape }) => [
        address,
        shape,
      ]),
    ).toEqual([
      ["https://a.example/l.jpg", 3],
      ["https://a.example/z.jpg", 3],
    ]);
  });
});

describe("each picture once", () => {
  test("in several sizes, by its address without what names a size", () => {
    for (const [a, b] of [
      ["p.jpg?w=300&q=60", "p.jpg?w=1600&q=80"],
      ["p-300x200.jpg", "p.jpg"],
      ["p-300x200.jpg", "p-1024x683.jpg"],
      ["p@2x.png", "p.png"],
      ["/236x/ab/p.jpg", "/736x/ab/p.jpg"],
      ["/w_300,c_fill/v1/p.jpg", "/w_1600/v1/p.jpg"],
      ["p_400x.jpg?v=3", "p_1200x.jpg?v=3"],
      ["/_next/image?url=%2Fp.jpg&w=640&q=75", "/_next/image?url=%2Fp.jpg&w=3840&q=75"],
    ] as const) {
      expect(sameness(at(a)), a).toBe(sameness(at(b)));
      expect(addresses(loaded(a, [300, 200]), loaded(b, [1500, 1000]))).toEqual([at(b)]);
      expect(addresses(loaded(b, [1500, 1000]), loaded(a, [300, 200]))).toEqual([at(b)]);
    }
  });

  test("but not two that only look alike", () => {
    for (const [a, b] of [
      ["p.jpg?id=1", "p.jpg?id=2"],
      ["poster-1.jpg", "poster-2.jpg"],
      ["/_next/image?url=%2Fp.jpg&w=640", "/_next/image?url=%2Fq.jpg&w=640"],
      ["/2024/p.jpg", "/2025/p.jpg"],
    ] as const) {
      expect(addresses(loaded(a, [300, 200]), loaded(b, [300, 200])), a).toHaveLength(2);
    }
  });

  test("many that wait behind the same placeholder are many", () => {
    const waiting = (path: string) =>
      thing({
        now: at("blank.gif"),
        plain: ["blank.gif"],
        later: [path],
        size: [1, 1],
        box: [400, 300],
      });
    expect(addresses(waiting("one.jpg"), waiting("two.jpg"), waiting("true"))).toEqual([
      at("one.jpg"),
      at("two.jpg"),
    ]);
  });
});

describe("what is no picture to take", () => {
  test("signs, trackers, lines and what has no web address", () => {
    expect(
      addresses(
        loaded("pixel.gif", [1, 1], { box: [1, 1] }),
        loaded("icon.png", [512, 512], { box: [24, 24] }),
        loaded("small.png", [96, 96], { box: [96, 96] }),
        loaded("mark.svg", [900, 900], { box: [80, 80] }),
        loaded("line.png", [1200, 4], { box: [1200, 4] }),
        thing({
          now: "data:image/png;base64,AAAA",
          plain: ["data:image/png;base64,AAAA"],
          size: [900, 900],
          box: [300, 300],
        }),
        thing({ now: "blob:https://a.example/1", size: [900, 900], box: [300, 300] }),
        thing({ plain: ["https://tracker.example/held-back"] }),
        thing({ plain: ["javascript:alert(1)", "file:///etc/hosts"], box: [300, 300] }),
      ),
    ).toEqual([]);
  });

  test("very wide, very tall and drawn ones are kept, with their shape", () => {
    const { pictures } = of(
      loaded("banner.jpg", [3000, 150]),
      loaded("page.png", [800, 9000]),
      loaded("drawing.svg", [24, 24], { box: [600, 400] }),
    );
    expect(pictures.map((one) => [one.address, one.shape])).toEqual([
      [at("page.png"), 800 / 9000],
      [at("banner.jpg"), 20],
      [at("drawing.svg"), 1],
    ]);
  });

  test("a password in an address never comes along, and one that is too long is left out", () => {
    expect(
      addresses(
        loaded("https://ann:secret@a.example/p.jpg", [900, 600]),
        loaded(`https://a.example/${"x".repeat(5000)}.jpg`, [900, 600]),
      ),
    ).toEqual(["https://a.example/p.jpg"]);
  });
});

describe("videos", () => {
  test("with a file are videos, shown by their poster", () => {
    const loop = thing({
      kind: "video",
      now: "blob:https://journal.example.org/1",
      plain: ["loop.m3u8", "loop.mp4"],
      poster: at("loop.jpg"),
      size: [1920, 1080],
      box: [640, 360],
    });
    expect(of(loop)).toMatchObject({
      streams: 0,
      pictures: [
        {
          kind: "video",
          address: at("loop.mp4"),
          shown: at("loop.jpg"),
          width: 1920,
          height: 1080,
        },
      ],
    });
  });

  test("that only stream are counted, and leave their poster", () => {
    const stream = thing({
      kind: "video",
      now: "blob:https://journal.example.org/1",
      poster: at("film.jpg"),
      size: [1920, 1080],
      box: [640, 360],
    });
    const empty = thing({ kind: "video", box: [640, 360] });
    expect(of(stream, { ...stream, poster: "" }, empty)).toMatchObject({
      streams: 2,
      pictures: [{ kind: "image", address: at("film.jpg") }],
    });
  });
});

test("the largest first, those of one size as they stand, and no more than fit", () => {
  const many = Array.from({ length: MOST_PICTURES + 12 }, (_, i) =>
    loaded(`p${i}.jpg`, [400, 300]),
  );
  const { pictures, beyond } = of(...many, loaded("hero.jpg", [2400, 1200]));
  expect(pictures).toHaveLength(MOST_PICTURES);
  expect(pictures.slice(0, 3).map((one) => one.address)).toEqual(
    ["hero.jpg", "p0.jpg", "p1.jpg"].map(at),
  );
  expect(beyond).toBe(13);
});

test("whatever the page answers, nothing breaks and nothing of it is trusted", () => {
  for (const answer of [
    undefined,
    null,
    7,
    "x",
    [],
    {},
    { things: 7 },
    { things: [null, 7, {}, []] },
  ]) {
    expect(picturesOf(answer)).toEqual({ pictures: [], beyond: 0, streams: 0, more: false });
  }
  const odd = { kind: "img", base: 7, now: {}, plain: "x", sets: [7], size: ["a", -1], box: null };
  expect(of(odd, { ...odd, kind: "ground", css: 7 }, { ...odd, kind: "video" }).pictures).toEqual(
    [],
  );
  const [one] = of(
    loaded("a.jpg", [900, Number.POSITIVE_INFINITY], {
      name: `\u202Eevil\n<img src=x>${"y".repeat(999)}`,
    }),
  ).pictures;
  expect(one?.name.startsWith("evil <img src=x>yyy")).toBe(true);
  expect(one?.name.length).toBeLessThanOrEqual(200);
});

test("what runs in the page sends nothing, keeps nothing and changes nothing", () => {
  const code = picturesInPage.toString();
  for (const word of [
    "textContent",
    "innerText",
    "innerHTML",
    "outerHTML",
    "value",
    "location",
    "cookie",
    "fetch",
    "XMLHttpRequest",
    "postMessage",
    "dispatchEvent",
    "setAttribute",
    "classList",
    "dataset",
    "append",
    "createElement",
    "Image",
    "eval",
  ]) {
    expect(code.match(new RegExp(`\\b${word}\\b`)), word).toBeNull();
  }
  expect(code).not.toMatch(/\.style\b/);
});
