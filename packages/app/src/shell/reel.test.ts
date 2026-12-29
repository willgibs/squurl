import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FrameTimes } from "./frameTimes.ts";
import { FilmReel } from "./reel.ts";

// A video as WebKit gives one: `seeked` comes before the picture, the frame is named after that, and
// the picture goes one frame on after a pause. A tick is 10 ms, a frame 40.

const EACH = 0.04;
const COUNT = 25;
const TIMES: FrameTimes = {
  at: Float64Array.from({ length: COUNT }, (_, i) => i * EACH),
  end: COUNT * EACH,
};

class Track {
  private is = true;
  constructor(private readonly back: () => void) {}
  get selected(): boolean {
    return this.is;
  }
  set selected(to: boolean) {
    if (to && !this.is) this.back();
    this.is = to;
  }
}

class Film extends EventTarget {
  paused = false;
  ended = false;
  muted = true;
  playbackRate = 1;
  duration = 60;
  /** The picture that is seen. */
  seen = 0;
  /** How long a seek takes, and the picture after it. */
  seekMs = 5;
  /** Where in a frame a seek lands on the next one, as WebKit's does in a WebM. */
  lateFrom = 1;
  seeking = false;
  /** The player reads no further: a seek waits until the picture was taken away and given back. */
  resting = false;
  /** How often that was. */
  anew = 0;
  /** So many seeks end and leave the picture that was there; Infinity: until it has read anew. */
  stale = 0;
  /** So many helps change nothing: neither another seek nor reading anew. */
  deaf = 0;
  /** The page holds too much memory: a pause lets go of the pictures, until it plays. */
  short = false;
  private bare = false;
  /** So many of those pauses come too late for the next frame. */
  runsOn = 0;
  /** So many of the frames that come as it plays are not named. */
  unnamed = 0;
  readonly videoTracks = [new Track(() => this.readAnew())];
  private at = 0;
  private asks: ((now: number, meta: object) => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  get currentTime(): number {
    return this.at;
  }
  set currentTime(to: number) {
    this.at = to;
    this.ended = false;
    this.seeking = true;
    if (!this.resting || !this.paused) this.go(to);
  }
  private readAnew(): void {
    this.anew++;
    if (this.deaf > 0) {
      this.deaf--;
      return;
    }
    this.resting = false;
    if (this.stale === Infinity) this.stale = 0;
    if (this.seeking) this.go(this.at);
  }
  private go(to: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.seeking = this.at !== to;
      this.dispatchEvent(new Event("seeked"));
      if (this.paused && this.bare) return;
      const slowly = this.playbackRate < 1 && this.stale + this.deaf === 0;
      if (!this.paused && (this.short || slowly))
        return this.goOn(Math.max(0, Math.ceil(to / EACH - 1e-6)));
      if (this.stale > 0 || this.deaf > 0) {
        if (this.stale > 0) this.stale--;
        else this.deaf--;
        return;
      }
      const part = to / EACH;
      const i = Math.floor(part + 1e-6);
      this.timer = setTimeout(() => this.draw(part - i > this.lateFrom ? i + 1 : i), 10);
    }, this.seekMs);
  }
  /** Playing after a seek into a frame, that one is not shown: the next is, when it is due. */
  private goOn(i: number): void {
    this.timer = setTimeout(
      () => {
        this.at = i * EACH;
        if (this.unnamed > 0) {
          this.unnamed--;
          this.seen = i;
        } else this.draw(i);
        if (!this.paused) this.goOn(i + 1);
      },
      ((i * EACH - this.at) * 1000) / this.playbackRate,
    );
  }
  draw(i: number): void {
    if (i === this.seen) return;
    this.seen = i;
    for (const ask of this.asks.splice(0))
      ask(performance.now(), { mediaTime: i * EACH, expectedDisplayTime: performance.now() });
  }
  requestVideoFrameCallback(ask: (now: number, meta: object) => void): number {
    return this.asks.push(ask);
  }
  cancelVideoFrameCallback(): void {
    this.asks = [];
  }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
    clearTimeout(this.timer);
    const on = this.seen + 1;
    if (this.short) {
      this.bare = true;
      if (this.runsOn > 0) {
        this.runsOn--;
        // Not taken back by the seek that follows, which draws nothing.
        setTimeout(() => this.draw(on), 3);
      }
      return;
    }
    this.timer = setTimeout(() => this.draw(on), 3);
  }
  async play(): Promise<void> {
    this.paused = false;
    this.bare = false;
    // Played at its end, it begins with its first frame.
    if (this.ended) this.draw(0);
    this.dispatchEvent(new Event("play"));
  }
}

/** What the video's file says of its frames. */
let told: FrameTimes | null;
class Reel extends FilmReel {
  protected override async read(): Promise<FrameTimes | null> {
    return told;
  }
}

let film: Film;
let reel: Reel;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) =>
    setTimeout(() => f(performance.now()), 10),
  );
  told = TIMES;
  FilmReel.blind = false;
  film = new Film();
  reel = new Reel(
    film as unknown as HTMLVideoElement,
    () => {},
    () => {},
  );
  film.draw(7);
});
afterEach(() => {
  reel.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("a frame back or on", () => {
  it("is the one beside the frame that was seen, though the picture went on after the pause", async () => {
    reel.step(1, false);
    await pass(200);
    expect([film.seen, reel.frame, reel.playing, reel.standing]).toEqual([8, 8, false, true]);
    reel.step(-1, false);
    await pass(200);
    expect([film.seen, reel.frame]).toEqual([7, 7]);
  });

  it("counts each press, and leaves out a held key's repeats while a frame is on its way", async () => {
    for (let i = 0; i < 3; i++) reel.step(1, false);
    await pass(300);
    expect(film.seen).toBe(10);
    film.seekMs = 100;
    reel.step(1, true);
    for (let i = 0; i < 9; i++) {
      await pass(10);
      reel.step(1, true);
    }
    await pass(500);
    expect(film.seen).toBe(11);
  });

  it("aims elsewhere in the frame where its middle shows the next one, and says what is seen", async () => {
    film.lateFrom = 0.3;
    reel.step(1, false);
    await pass(500);
    expect([film.seen, reel.frame]).toEqual([8, 8]);
    // Nothing leads to it: the frame that is there is the one that is told.
    film.lateFrom = -1;
    reel.step(1, false);
    await pass(1000);
    expect(reel.frame).toBe(film.seen);
  });

  it("is felt for where the file says nothing of its frames", async () => {
    told = null;
    for (const by of [1, 1, -1, -1, -1] as const) {
      const from = film.seen;
      reel.step(by, false);
      await pass(from === 7 && by === 1 ? 600 : 500);
      expect(film.seen - from).toBe(by);
    }
    expect(reel.count).toBe(0);
  });

  it("stops at both ends of a long video", async () => {
    reel.step(1, false);
    await pass(200);
    reel.stand(COUNT - 1);
    await pass(200);
    reel.step(1, false);
    await pass(200);
    expect(film.seen).toBe(COUNT - 1);
    reel.stand(0);
    await pass(200);
    reel.step(-1, false);
    await pass(200);
    expect(film.seen).toBe(0);
  });
});

describe("slowly", () => {
  it("shows every frame, each as long as the last, and is playing all the while", async () => {
    const changes: number[] = [];
    let was = film.seen;
    reel.press();
    for (let ms = 0; ms < 2000; ms += 5) {
      await pass(5);
      expect(reel.playing).toBe(true);
      if (film.seen === was) continue;
      expect(film.seen - was).toBe(1);
      was = film.seen;
      changes.push(ms);
    }
    expect(film.paused).toBe(true);
    const stays = changes.slice(2).map((ms, i) => ms - (changes[i + 1] as number));
    expect(stays.length).toBeGreaterThan(8);
    expect(Math.max(...stays) - Math.min(...stays)).toBeLessThanOrEqual(10);
  });

  it("goes on as before when S is let go, and stays at what the press gave when it was tapped", async () => {
    reel.press();
    await pass(400);
    reel.release(false);
    expect([reel.speed, film.paused, reel.playing]).toEqual([1, false, true]);
    for (const speed of [0.25, 0.5, 1]) {
      reel.press();
      expect(reel.speed).toBe(speed);
      await pass(50);
      reel.release(true);
      expect([reel.speed, reel.playing]).toEqual([speed, true]);
    }
  });

  it("stands again when S is let go where it stood", async () => {
    reel.step(1, false);
    await pass(200);
    reel.press();
    await pass(600);
    expect(film.seen).toBeGreaterThan(9);
    reel.release(false);
    await pass(200);
    expect([reel.playing, reel.standing, reel.frame]).toEqual([false, true, film.seen]);
  });
});

describe("a stretch", () => {
  const ends = () => reel.stretch && [reel.stretch.from, reel.stretch.to];
  beforeEach(() => reel.know());

  it("has at least two frames, whichever end is set where", () => {
    reel.setEnd("from", 10);
    expect(ends()).toEqual([10, COUNT - 1]);
    reel.setEnd("to", 14);
    expect(ends()).toEqual([10, 14]);
    reel.setEnd("from", 20);
    expect(ends()).toEqual([20, COUNT - 1]);
    reel.setEnd("to", 5);
    expect(ends()).toEqual([0, 5]);
    reel.setEnd("to", 0);
    expect(ends()).toEqual([0, 1]);
    reel.setEnd("from", COUNT + 3);
    expect(ends()).toEqual([COUNT - 2, COUNT - 1]);
  });

  it("is none where it would be the whole video", () => {
    reel.setEnd("from", 3);
    reel.setEnd("from", 0);
    expect(reel.stretch).toBeNull();
  });

  it("goes back to its first frame as its last is over, and in slow play too", async () => {
    reel.setStretch({ from: 8, to: 11 });
    film.draw(11);
    await pass(60);
    expect(film.seen).toBe(8);
    reel.press();
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) {
      await pass(5);
      seen.add(film.seen);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([8, 9, 10, 11]);
  });
});

describe("a step just after the video was taken elsewhere", () => {
  it("goes on from where it was taken to, also before the picture of it is there", async () => {
    film.pause();
    await vi.advanceTimersByTimeAsync(50);
    // By a key, with the bar never opened: no times have been read.
    reel.take(0.8);
    reel.step(1, false);
    await vi.advanceTimersByTimeAsync(200);
    expect(reel.frame).toBe(21);
    expect(film.seen).toBe(21);
  });
});

describe("the video taken elsewhere while a step is under way", () => {
  // Nothing plays, and 7 is seen.
  beforeEach(async () => {
    film.pause();
    await pass(50);
    film.draw(7);
  });

  it("stays where it was taken to, whether or not the frames' times were read by then", async () => {
    reel.step(1, false);
    reel.take(0.8);
    await pass(300);
    expect([film.seen, reel.frame]).toEqual([20, 20]);
    reel.step(1, false);
    await pass(10);
    reel.take(0.4);
    await pass(300);
    expect([film.seen, reel.frame]).toEqual([10, 10]);
  });

  it("goes on from there with the next step", async () => {
    reel.step(1, false);
    reel.take(0.8);
    reel.step(1, false);
    await pass(300);
    expect([film.seen, reel.frame]).toEqual([21, 21]);
    reel.step(1, false);
    reel.take(0.4);
    reel.step(1, false);
    await pass(300);
    expect([film.seen, reel.frame]).toEqual([11, 11]);
  });
});

describe("a seek the player reads no further for", () => {
  const rests = async () => {
    film.pause();
    await pass(50);
    film.resting = true;
  };

  it("ends all the same, by the bar, a step and a moment that is gone to, and it stays paused", async () => {
    await reel.know();
    const play = vi.spyOn(film, "play");
    const ways: [() => void, number][] = [
      [() => reel.take(0.8), 20],
      [() => reel.step(1, false), 21],
      [() => void reel.standAt(0.2), 5],
    ];
    for (const [go, seen] of ways) {
      await rests();
      go();
      await pass(700);
      expect([film.seen, film.seeking, film.paused]).toEqual([seen, false, true]);
    }
    expect(play).not.toHaveBeenCalled();
  });

  it("is looked after again when another was asked for before the first had ended", async () => {
    await rests();
    film.resting = false;
    reel.take(0.4);
    await pass(3);
    film.resting = true;
    reel.take(0.8);
    await pass(700);
    expect([film.seen, film.seeking]).toEqual([20, false]);
  });

  it("leaves a slow one more time with each look, and one that plays alone", async () => {
    await rests();
    film.resting = false;
    film.seekMs = 900;
    reel.take(0.8);
    await pass(5000);
    // Begun anew after 500 ms, it has 1000 more before the next look.
    expect([film.seen, film.anew]).toEqual([20, 1]);
    film.anew = 0;
    await film.play();
    reel.take(0.2);
    await pass(5000);
    expect([film.seen, film.anew]).toEqual([5, 0]);
  });
});

describe("a seek that ends with the picture that was there", () => {
  it.each([
    [1, "asked again at once", 0],
    [Number.POSITIVE_INFINITY, "asked again after it has read anew", 1],
  ])("is no arrival (%s): %s", async (stale, _, anew) => {
    film.pause();
    await pass(50);
    film.stale = stale;
    reel.take(0.8);
    await pass(2000);
    expect([film.seen, film.anew, film.paused]).toEqual([20, anew, true]);
  });

  it("is helped on past six helps that did nothing", async () => {
    film.pause();
    await pass(50);
    // The jump's own seek leaves the picture, and so do six helps.
    film.stale = 1;
    film.deaf = 6;
    reel.take(0.8);
    await pass(600);
    expect(film.seen).not.toBe(20);
    await pass(3000);
    expect([film.seen, film.deaf, film.paused]).toEqual([20, 0, true]);
  });

  it("is helped later and later, and let be after ten seconds, or where it plays", async () => {
    film.pause();
    await pass(50);
    const asked: number[] = [];
    film.addEventListener("seeked", () => {
      if (film.playbackRate === 1) asked.push(performance.now());
    });
    film.stale = 1000;
    const from = performance.now();
    reel.take(0.8);
    await pass(60_000);
    // Between the first two of them and the rest it was played over.
    const waits = asked.slice(3).map((at, i) => at - (asked[i + 2] as number));
    expect(waits.length).toBeGreaterThan(2);
    expect(waits).toEqual([...waits].sort((a, b) => a - b));
    expect((asked.at(-1) as number) - from).toBeGreaterThan(5000);
    expect((asked.at(-1) as number) - from).toBeLessThan(10_000);
    asked.length = 0;
    await film.play();
    reel.take(0.4);
    await pass(5000);
    expect(asked.length).toBe(1);
  });

  it("ends in what was asked for next", async () => {
    film.pause();
    await pass(50);
    film.stale = 1000;
    reel.take(0.8);
    await pass(1500);
    film.stale = 0;
    reel.take(0.2);
    await pass(20_000);
    expect([film.seen, film.currentTime]).toEqual([5, 0.2]);
  });

  it("is at the moment that was asked for, not at the middle of its frame", async () => {
    film.pause();
    await pass(50);
    for (const [to, seen] of [
      [0.99, 24],
      [0, 0],
    ] as const) {
      film.stale = 1;
      reel.take(to);
      await pass(500);
      expect([film.seen, film.currentTime]).toEqual([seen, to]);
    }
  });
});

describe("a video whose pictures were let go of as it was paused", () => {
  /** What was said of it to whoever listens. */
  let said: { playing: boolean; muted: boolean }[];
  beforeEach(async () => {
    reel.close();
    said = [];
    const tell = () => said.push({ playing: reel.playing, muted: reel.muted });
    reel = new Reel(film as unknown as HTMLVideoElement, tell, () => {});
    for (const what of ["play", "pause", "seeked"]) film.addEventListener(what, tell);
    film.draw(8);
    film.muted = false;
    film.short = true;
    reel.pause();
    said.length = 0;
    await pass(50);
  });

  it("shows where it was taken to all the same, by the bar, a step and a moment", async () => {
    const ways: [() => void, number, number][] = [
      [() => reel.take(0.81), 20, 0.81],
      [() => reel.take(0.2), 5, 0.2],
      [() => reel.step(1, false), 6, 0.26],
      [() => reel.step(-1, false), 5, 0.22],
      [() => void reel.standAt(0.6), 15, 0.62],
      [() => reel.take(0), 0, 0],
      [() => reel.take(0.99), 24, 0.99],
    ];
    for (const [go, seen, at] of ways) {
      go();
      await pass(1500);
      expect([film.seen, film.paused, reel.moment <= film.currentTime]).toEqual([seen, true, true]);
      expect(film.currentTime).toBeCloseTo(at, 6);
    }
  });

  it("is paused for everybody else meanwhile, and keeps its sound and its speed", async () => {
    const play = vi.spyOn(film, "play");
    reel.take(0.8);
    let silent = true;
    for (let ms = 0; ms < 1500; ms += 5) {
      await pass(5);
      silent &&= film.paused || film.muted;
    }
    expect(play).toHaveBeenCalled();
    expect(silent).toBe(true);
    expect(said.length).toBeGreaterThan(0);
    expect(said.filter((s) => s.playing || s.muted)).toEqual([]);
    expect([film.muted, film.playbackRate, film.paused]).toEqual([false, 1, true]);
  });

  it("is played over again where the next frame was drawn after the pause", async () => {
    for (const [go, seen] of [
      [() => reel.take(0.81), 20],
      [() => reel.step(1, false), 21],
      [() => reel.step(1, false), 22],
      [() => reel.step(-1, false), 21],
    ] as [() => void, number][]) {
      film.runsOn = 1;
      go();
      await pass(2500);
      expect([film.seen, reel.frame, film.runsOn, film.paused]).toEqual([seen, seen, 0, true]);
    }
  });

  it("is played over again where the frame went by without being named", async () => {
    film.unnamed = 1;
    reel.take(0.8);
    await pass(2500);
    expect([film.seen, film.paused]).toEqual([20, true]);
  });

  it("plays, and goes elsewhere, at any moment of it", async () => {
    for (let ms = 0; ms < 400; ms += 20) {
      reel.pause();
      await pass(300);
      reel.take(0.8);
      await pass(ms);
      reel.play();
      await pass(10);
      expect([film.paused, film.muted, film.playbackRate, reel.playing]).toEqual([
        false,
        false,
        1,
        true,
      ]);
      reel.pause();
      await pass(300);
      reel.take(0.8);
      await pass(ms);
      reel.take(0.4);
      await pass(1500);
      expect([film.seen, film.currentTime, film.paused, film.muted]).toEqual([
        10,
        0.4,
        true,
        false,
      ]);
    }
  });

  it("shows pictures along the way as it is dragged, and the last place in the end", async () => {
    const drag = async () => {
      const seen = new Set<number>();
      for (let n = 40; n <= 160; n++) {
        const to = n / 200;
        reel.take(to);
        await pass(12);
        expect([reel.moment, reel.playing]).toEqual([to, false]);
        seen.add(film.seen);
      }
      await pass(1500);
      expect([film.seen, film.paused, film.muted]).toEqual([20, true, false]);
      expect(film.currentTime).toBeCloseTo(0.8, 6);
      return seen.size;
    };
    // That it draws nothing is known once it was let rest, and then of the next video too.
    await drag();
    reel.take(0.2);
    await pass(1500);
    expect(await drag()).toBeGreaterThan(4);
    reel.close();
    reel = new Reel(
      film as unknown as HTMLVideoElement,
      () => {},
      () => {},
    );
    await reel.know();
    reel.take(0.2);
    await pass(1500);
    expect(await drag()).toBeGreaterThan(4);
  });

  it("gets there without its first frame between, where it stood at its end", async () => {
    reel.take(0.99);
    await pass(1500);
    const seen: number[] = [];
    const draw = film.draw.bind(film);
    film.draw = (i) => {
      seen.push(i);
      draw(i);
    };
    film.ended = true;
    reel.step(-1, false);
    await pass(1500);
    expect([film.seen, seen.includes(0)]).toEqual([23, false]);
  });

  it("gets there soon where a seek of the paused video never ends", async () => {
    reel.take(0.2);
    await pass(1500);
    film.resting = true;
    reel.take(0.8);
    await pass(800);
    expect([film.seen, film.paused]).toEqual([20, true]);
    reel.step(1, false);
    await pass(800);
    expect([film.seen, film.paused]).toEqual([21, true]);
  });

  it("is not played once it draws again", async () => {
    reel.take(0.8);
    await pass(1500);
    film.short = false;
    reel.take(0.4);
    await pass(1500);
    const play = vi.spyOn(film, "play");
    for (const [to, seen] of [
      [0.8, 20],
      [0.2, 5],
    ] as const) {
      reel.take(to);
      await pass(300);
      expect([film.seen, film.paused]).toEqual([seen, true]);
    }
    reel.step(1, false);
    await pass(300);
    expect(film.seen).toBe(6);
    expect(play).not.toHaveBeenCalled();
  });

  it("moves in slow play too, by the engine's own, and without a sound", async () => {
    reel.take(0.2);
    await pass(1500);
    reel.setSpeed(0.25);
    reel.play();
    await pass(1500);
    expect([film.paused, film.playbackRate, film.muted]).toEqual([false, 0.25, true]);
    expect([reel.playing, reel.muted]).toEqual([true, false]);
    const from = film.seen;
    await pass(1600);
    expect(film.seen - from).toBe(10);
    reel.pause();
    expect([film.paused, film.muted]).toEqual([true, false]);
  });
});
