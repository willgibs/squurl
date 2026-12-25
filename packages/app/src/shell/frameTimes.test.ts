import { describe, expect, it } from "vitest";
import { type FrameTimes, frameAt, frameTimesOf, type ReadBytes } from "./frameTimes.ts";

// The files are put together here, box by box, as cameras and browsers write them.

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, ...parts: number[][]) => {
  const inside = parts.flat();
  return [...u32(inside.length + 8), ...text(type), ...inside];
};
const pairs = (...rows: [number, number][]) => [
  ...u32(0),
  ...u32(rows.length),
  ...rows.flat().flatMap(u32),
];

interface Track {
  kind?: string;
  scale?: number;
  id?: number;
  /** How many frames, and how long each. */
  lengths: [number, number][];
  later?: [number, number][];
  /** How long, from where: in the file's units (1,000) and the track's. */
  cuts?: [number, number][];
}
const track = ({ kind = "vide", scale = 600, id = 1, lengths, later, cuts }: Track) =>
  box(
    "trak",
    box("tkhd", u32(0), u32(0), u32(0), u32(id), u32(0)),
    cuts
      ? box(
          "edts",
          box(
            "elst",
            u32(0),
            u32(cuts.length),
            cuts.flatMap(([d, m]) => [...u32(d), ...u32(m), ...u32(0x10000)]),
          ),
        )
      : [],
    box(
      "mdia",
      box("mdhd", u32(0), u32(0), u32(0), u32(scale), u32(0)),
      box("hdlr", u32(0), u32(0), text(kind), u32(0)),
      box(
        "minf",
        box("stbl", box("stts", pairs(...lengths)), later ? box("ctts", pairs(...later)) : []),
      ),
    ),
  );
const moov = (...parts: number[][]) =>
  box("moov", box("mvhd", u32(0), u32(0), u32(0), u32(1000), u32(0)), ...parts);
const FTYP = box("ftyp", text("isom"), u32(0));

/** Reads as the app serves: ranges, and never past the end. */
function serve(file: number[]): ReadBytes & { asked: number } {
  const all = Uint8Array.from(file);
  const read = async (from: number, length: number) => {
    read.asked++;
    return { bytes: all.slice(from, from + length), total: all.length };
  };
  read.asked = 0;
  return read;
}
const timesOf = async (file: number[]) => {
  const t = await frameTimesOf(serve(file));
  return t && { at: [...t.at].map((n) => Number(n.toFixed(4))), end: Number(t.end.toFixed(4)) };
};

describe("an MP4 or a MOV", () => {
  it("says when each frame begins, at any rate and an uneven one", async () => {
    expect(await timesOf([...FTYP, ...moov(track({ lengths: [[3, 25]] }))])).toEqual({
      at: [0, 0.0417, 0.0833],
      end: 0.125,
    });
    expect(
      await timesOf([
        ...FTYP,
        ...moov(
          track({
            lengths: [
              [2, 10],
              [1, 120],
              [2, 20],
            ],
          }),
        ),
      ]),
    ).toEqual({ at: [0, 0.0167, 0.0333, 0.2333, 0.2667], end: 0.3 });
  });

  it("puts frames kept out of order in the order they are seen, from where the film begins", async () => {
    // Four frames, the last of them kept second. The film begins where the first is seen.
    const file = moov(
      track({
        lengths: [[4, 100]],
        later: [
          [1, 200],
          [1, 400],
          [1, 100],
          [1, 100],
        ],
        cuts: [[667, 200]],
      }),
    );
    expect(await timesOf([...FTYP, ...file])).toEqual({
      at: [0, 0.1667, 0.3333, 0.5],
      end: 0.6667,
    });
  });

  it("finds its table after the film, past what is not read", async () => {
    const file = [
      ...FTYP,
      ...box("mdat", Array(200_000).fill(7)),
      ...moov(track({ lengths: [[2, 300]] })),
    ];
    const read = serve(file);
    expect([...((await frameTimesOf(read))?.at ?? [])]).toEqual([0, 0.5]);
    expect(read.asked).toBe(2);
  });

  it("takes the picture's track, not the sound's", async () => {
    const file = moov(
      track({ kind: "soun", lengths: [[900, 1]] }),
      track({ id: 2, lengths: [[2, 300]] }),
    );
    expect((await timesOf([...FTYP, ...file]))?.at).toEqual([0, 0.5]);
  });

  it("waits where the film begins later, and starts within a frame where it was cut in one", async () => {
    const wait: [number, number] = [500, 0xffffffff];
    const later = moov(track({ lengths: [[2, 300]], cuts: [wait, [1000, 0]] }));
    expect(await timesOf([...FTYP, ...later])).toEqual({ at: [0.5, 1], end: 1.5 });
    const cut = moov(track({ lengths: [[4, 300]], cuts: [[1250, 450]] }));
    expect(await timesOf([...FTYP, ...cut])).toEqual({ at: [0, 0.25, 0.75], end: 1.25 });
  });

  it("is gone through piece by piece when it was recorded in pieces", async () => {
    const mvex = box("mvex", box("trex", u32(0), u32(1), u32(1), u32(20), u32(0), u32(0)));
    const piece = (start: number, run: number[]) =>
      box(
        "moof",
        box("mfhd", u32(0), u32(1)),
        box("traf", box("tfhd", u32(0), u32(1)), box("tfdt", u32(0), u32(start)), run),
      );
    const file = [
      ...FTYP,
      ...moov(track({ lengths: [] }), mvex),
      ...piece(0, box("trun", u32(0), u32(2))),
      ...box("mdat", Array(500).fill(1)),
      // Its own lengths, and one frame seen later than it is kept.
      ...piece(40, box("trun", u32(0x900), u32(2), u32(60), u32(0), u32(30), u32(30))),
    ];
    expect(await timesOf(file)).toEqual({ at: [0, 0.0333, 0.0667, 0.2167], end: 0.2667 });
  });

  it("says nothing where it does not add up", async () => {
    const good = moov(track({ lengths: [[3, 25]] }));
    for (const file of [
      [],
      text("not a film at all, only words"),
      [...FTYP, ...good.slice(0, good.length - 60)],
      // More frames than any film has, in twelve bytes.
      [...FTYP, ...moov(track({ lengths: [[0xffffffff, 1]] }))],
      [...FTYP, ...moov(track({ scale: 0, lengths: [[3, 25]] }))],
      // Put together from two parts of itself.
      [
        ...FTYP,
        ...moov(
          track({
            lengths: [[9, 100]],
            cuts: [
              [500, 0],
              [500, 600],
            ],
          }),
        ),
      ],
      [...FTYP, ...u32(4), ...text("mdat")],
      [...FTYP, ...u32(0x7fffffff), ...text("moov")],
    ])
      expect(await timesOf(file)).toBeNull();
  });
});

describe("a WebM", () => {
  const size = (n: number) => (n < 127 ? [0x80 | n] : [0x10 | (n >>> 24), ...u32(n).slice(1)]);
  const el = (id: number[], inside: number[]) => [...id, ...size(inside.length), ...inside];
  const OPEN = [0x01, 255, 255, 255, 255, 255, 255, 255];
  const block = (time: number, on = 1) => el([0xa3], [0x80 | on, ...u16(time), 0x80, 9, 9, 9]);
  const cluster = (at: number, ...blocks: number[][]) => [
    ...[0x1f, 0x43, 0xb6, 0x75],
    ...OPEN,
    ...el([0xe7], u16(at)),
    ...blocks.flat(),
  ];
  const file = (...clusters: number[][]) => [
    ...el([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x86, 0x81, 1]),
    ...[0x18, 0x53, 0x80, 0x67],
    ...OPEN,
    ...el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40])),
    ...el(
      [0x16, 0x54, 0xae, 0x6b],
      [
        ...el([0xae], [...el([0xd7], [1]), ...el([0x83], [2])]),
        ...el([0xae], [...el([0xd7], [2]), ...el([0x83], [1])]),
      ],
    ),
    ...clusters.flat(),
  ];

  it("is gone through block by block, as a browser records it: uneven, and with no length", async () => {
    const t = await timesOf(
      file(
        cluster(0, block(0, 2), block(5), block(17, 2), block(76, 2)),
        cluster(500, block(0, 2)),
      ),
    );
    expect(t).toEqual({ at: [0, 0.017, 0.076, 0.5], end: 0.6667 });
  });

  it("says nothing where it is cut in the middle of a word", async () => {
    expect(await timesOf([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00])).toBeNull();
    expect(await timesOf(file())).toBeNull();
  });
});

describe("frameAt", () => {
  const t: FrameTimes = { at: Float64Array.of(0, 1 / 30, 2 / 30, 0.5), end: 0.6 };
  it("names the last frame that has begun", () => {
    expect([-1, 0, 0.02, 0.034, 0.3, 0.5, 9].map((s) => frameAt(t, s))).toEqual([
      0, 0, 0, 1, 2, 3, 3,
    ]);
  });
  it("finds a frame by its time in thousandths, which is a hair before it begins", () => {
    expect(frameAt(t, 0.033)).toBe(1);
    expect(frameAt(t, 0.067)).toBe(2);
  });
});
