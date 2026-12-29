// What moves in the focused view, frame by frame: a video (FilmReel) or an animated picture
// (DrawnReel). Whether it is playing, how fast, which frame is seen and which stretch goes round are
// said here and nowhere else: an element's own `paused` is true all the while a video plays slowly.
//
// Three things WebKit says of a video are not so, and are not used. `seeked` comes before the new
// picture is there, `currentTime` after a pause can name the frame beside the one that is seen, and
// the picture can go one frame on after `pause()`. Only requestVideoFrameCallback names the frame.
import { type FrameTimes, frameAt, frameEnd, frameStart, readFrameTimes } from "./frameTimes.ts";
import { nextSpeed, repeats, type Speed } from "./playback.ts";

/** The frames that go round, both ends among them. */
export interface Stretch {
  from: number;
  to: number;
}

/** A frame is asked for so long before it is due, in whole ticks of the screen: long enough to come
 * and be drawn, and always the same, so that each stays as long as the next. */
const LEAD_MS = 45;
/** A stretch turns so long before its last frame is over, until one turn has told how long it takes. */
const TURN_MS = 30;
/** A frame shorter than this can be over before the engine has heard that it is the last. */
const SHORT_S = 0.025;
const LATE_MS = 24;
/** The last frame of a stretch is on the screen by then. */
const UP_MS = 4;
/** After `seeked`, the frame is named within this or it is another one. */
const NAMED_MS = 80;
/** A seek that never ends (a file gone meanwhile) is given up. */
const LOST_MS = 4000;
/** A seek that takes longer may be waiting for a part of the file that nobody reads. */
const STUCK_MS = 500;
/** A picture so near to the moment that was asked for, in seconds, is that one or as good. */
const NEAR_S = 0.05;
/** So often a seek that does not end is looked after, each time twice as late as the time before. */
const LOOKS = 4;
/** A jump without its picture is helped so often at once, for nearly always that does it. */
const QUICK_HELPS = 4;
/** Each further help waits half as long again as the one before it, the first so long. */
const HELP_AGAIN_MS = 240;
/** So long after the jump what is seen stays: the frames of some films cannot be named. */
const HELPED_MS = 10_000;
/** Without the frames' times, the next one is looked for in steps of this many seconds. */
const FEEL = 0.008;
/** Played over for its picture, a frame lasts so many seconds: long enough to stop on it. */
const OVER_S = 0.16;
/** It begins to play so many seconds before the frame does. */
const HAIR_S = 0.005;
/** So long, and so often, a frame is waited for that way. */
const OVER_MS = 600;
const OVERS = 4;
/** As long as it is not known that this is what helps. */
const FIRST_OVERS = 2;
/** The next frame, if it was on its way as the video was stopped, is drawn within so long. */
const STAYS_MS = 50;
/** Where a seek draws nothing it ends within a few milliseconds, or never. */
const BLIND_LOST_MS = 250;

const tick = () => new Promise<number>((r) => requestAnimationFrame(r));

export abstract class Reel {
  speed: Speed = 1;
  stretch: Stretch | null = null;
  /** Stopped to be looked at frame by frame, not only paused. */
  standing = false;
  /** The frame that is seen; -1 until one is known. */
  frame = -1;
  /** The frames' times: undefined until they were asked for, null where there are none. */
  times: FrameTimes | null | undefined;
  protected gone = false;
  /** Goes up with everything that changes how it plays: what was under way then ends. */
  protected turn = 0;
  private asked: Promise<FrameTimes | null> | null = null;
  private goal: number | null = null;
  private moving = false;
  /** Steps pressed before the times were there. */
  private early = 0;
  private pressed: { speed: Speed; playing: boolean } | null = null;
  protected readonly changed: () => void;
  protected readonly drew: () => void;

  /** `changed`: how it plays, or the frame it stands on; `drew`: another frame, while it plays. */
  constructor(changed: () => void, drew: () => void) {
    this.changed = changed;
    this.drew = drew;
  }

  abstract get playing(): boolean;
  /** The moment that is seen, in seconds: of the frame itself where that is known. */
  abstract get moment(): number;
  /** How many frames there are; 0 while that is not known. */
  get count(): number {
    return this.times?.at.length ?? 0;
  }
  /** Whether it begins again by itself. */
  protected abstract get round(): boolean;
  protected abstract read(): Promise<FrameTimes | null>;
  /** Plays on from the frame that is seen, at the speed that is set. */
  protected abstract run(): void;
  /** Stops where it is. */
  protected abstract halt(): void;
  /** Stands on a frame, and resolves once that one is seen or another is all there is. */
  protected abstract show(i: number): Promise<void>;
  /** One frame back or on without knowing their times. */
  protected abstract feel(by: 1 | -1): Promise<void>;

  /** Reads the frames' times, once. */
  know(): Promise<FrameTimes | null> {
    this.asked ??= this.read().then((t) => {
      if (this.gone) return null;
      this.times = t;
      this.known();
      this.changed();
      return t;
    });
    return this.asked;
  }
  protected known(): void {}

  play(): void {
    this.end();
    this.standing = false;
    this.run();
    this.changed();
  }

  pause(): void {
    this.pressed = null;
    this.end();
    this.standing = false;
    this.halt();
    this.changed();
  }

  /** What was under way ends here. */
  protected end(): void {
    this.turn++;
    this.goal = null;
    this.early = 0;
    this.drop();
  }
  /** A frame on its way is not waited for any longer. */
  protected drop(): void {}

  // ------------------------------------------------------------------ frames

  /** A frame back or on. Of a held key's repeats those that come while a frame is on its way are
   * left out, so that it stops when the key is let go; each single press counts. */
  step(by: 1 | -1, held: boolean): void {
    if (held && (this.goal !== null || this.moving)) return;
    if (!this.standing || this.playing) {
      const from = this.frame;
      this.end();
      this.pressed = null;
      this.halt();
      this.frame = from;
      this.standing = true;
      this.changed();
    }
    if (this.times) {
      this.stand(this.beside(this.goal ?? this.frame, by));
      return;
    }
    this.early += by;
    void this.stepEarly();
  }

  private async stepEarly(): Promise<void> {
    if (this.moving) return;
    this.moving = true;
    const turn = this.turn;
    const known = await this.know();
    if (known && turn === this.turn) {
      const to = Math.min(known.at.length - 1, Math.max(0, this.frame + this.early));
      this.early = 0;
      this.moving = false;
      this.stand(to);
      return;
    }
    while (!known && this.early !== 0 && turn === this.turn && !this.gone) {
      const by = this.early > 0 ? 1 : -1;
      this.early -= by;
      await this.feel(by);
      this.changed();
    }
    this.moving = false;
    // Pressed after what was under way had ended, and not taken up by it.
    if (this.early !== 0 && !this.gone) void this.stepEarly();
  }

  /** The frame before or after one; at the ends of what goes round, the other end. */
  private beside(i: number, by: 1 | -1): number {
    const last = this.count - 1;
    const to = i + by;
    if (to >= 0 && to <= last) return to;
    return this.round ? (to < 0 ? last : 0) : i;
  }

  /** Stands on a frame; asked again on the way there, it goes to the last one asked for. */
  stand(i: number): void {
    if (this.playing) this.halt();
    this.standing = true;
    this.goal = i;
    if (!this.moving) void this.follow();
  }

  private async follow(): Promise<void> {
    this.moving = true;
    while (this.goal !== null && !this.gone) {
      const to = this.goal;
      await this.show(to);
      if (this.goal === to) this.goal = null;
      this.changed();
    }
    this.moving = false;
  }

  /** Stands on the frame that is seen, or on the one it is on its way to, and resolves once it is
   * there. */
  async settle(): Promise<void> {
    await this.know();
    if (this.playing || !this.standing) {
      const at = this.frame;
      this.end();
      this.halt();
      this.frame = at;
    }
    if (this.times) this.stand(this.goal ?? Math.max(0, this.frame));
    while (this.moving && !this.gone) await tick();
  }

  // ------------------------------------------------------------------- speed

  /** S goes down: the next speed at once, also where it stood. */
  press(): void {
    if (this.pressed) return;
    this.pressed = { speed: this.speed, playing: this.playing };
    this.speed = nextSpeed(this.speed);
    this.again();
  }

  /** S is let go: tapped, what the press gave stays; held, all is as before. */
  release(tapped: boolean): void {
    const was = this.pressed;
    this.pressed = null;
    if (!was || tapped) return;
    this.speed = was.speed;
    if (was.playing) this.again();
    else {
      this.end();
      this.halt();
      this.standing = true;
      this.changed();
    }
  }
  get held(): boolean {
    return this.pressed !== null;
  }

  setSpeed(speed: Speed): void {
    this.speed = speed;
    if (this.playing) this.again();
    else this.changed();
  }

  private again(): void {
    const from = this.frame;
    this.end();
    this.halt();
    this.frame = from;
    this.standing = false;
    this.run();
    this.changed();
  }

  // ----------------------------------------------------------------- stretch

  /** One end of the stretch, at a frame; the other stays, or gives way so that two are left. */
  setEnd(which: "from" | "to", i: number): void {
    const last = this.count - 1;
    if (last < 1) return;
    const was = this.stretch ?? { from: 0, to: last };
    const at = Math.min(last, Math.max(0, i));
    const next =
      which === "from"
        ? { from: Math.min(at, last - 1), to: at < was.to ? was.to : last }
        : { from: at > was.from ? was.from : 0, to: Math.max(at, 1) };
    this.setStretch(next.from === 0 && next.to === last ? null : next);
  }

  /** One end at the frame that is seen. */
  mark(which: "from" | "to"): void {
    void this.know().then(() => {
      if (!this.gone && this.frame >= 0) this.setEnd(which, this.frame);
    });
  }

  setStretch(stretch: Stretch | null): void {
    this.stretch = stretch;
    this.changed();
  }

  /** The frame after one while it plays: back to the start of what goes round; null at the end. */
  protected after(i: number): number | null {
    const last = this.stretch?.to ?? this.count - 1;
    if (i < last) return i + 1;
    return this.stretch ? this.stretch.from : this.round ? 0 : null;
  }

  close(): void {
    this.gone = true;
    this.end();
  }
}

// -------------------------------------------------------------------- a video

type Aim = "middle" | "start" | "end";

/** WebKit gives a video's tracks, Chromium does not. */
interface WithTracks {
  readonly videoTracks?: { readonly [i: number]: { selected: boolean } };
}

export class FilmReel extends Reel {
  private readonly v: HTMLVideoElement;
  private readonly reading = new AbortController();
  /** Played by the clock below, not by the element. */
  private slowly = false;
  /** The time of the frame the engine named last. */
  private named = 0;
  /** It has named one of this video. */
  private any = false;
  /** That frame was stood on, and nothing has played since. */
  private settled = false;
  private hears: ((frame: number) => void) | null = null;
  private stop: (() => void) | null = null;
  private watching = 0;
  private turning: ReturnType<typeof setTimeout> | undefined;
  private stuck: ReturnType<typeof setTimeout> | undefined;
  private proving: ReturnType<typeof setTimeout> | undefined;
  /** The time it was sent to last, which one of its trips that is, and the frame that is seen. */
  private aimed = 0;
  private trip = 0;
  private shown = 0;
  /** Until when this jump is helped, how often it was, and whether it has read anew since it was asked. */
  private helpedUntil = 0;
  private helps = 0;
  private anew = false;
  /** Paused, a video of this page drew nothing and playing it did: each is played over a frame then as
   * soon as one stays away, until one draws again while it is paused. */
  static blind = false;
  /** On its way from one place it was taken to, by playing over, to the last one. */
  private chasing = false;
  /** It plays for the picture of one frame, and is paused for everybody else. */
  private peeking = false;
  /** Whether its sound was off before it was silenced here; null while nothing is. */
  private hushed: boolean | null = null;
  /** When it was sent back to a stretch's start, and how long that takes here. */
  private turnedAt = 0;
  private takes = TURN_MS;
  /** Where in a frame a seek is sure to find it: its middle, but for a WebM of an uneven rate. */
  private aim: Aim = "middle";

  constructor(v: HTMLVideoElement, changed: () => void, drew: () => void) {
    super(changed, drew);
    this.v = v;
    v.addEventListener("seeked", this.arrived);
    this.watch();
  }

  get playing(): boolean {
    return this.slowly || (!this.peeking && !this.v.paused && !this.v.ended);
  }
  /** Whether its sound is off for the person, whatever it is silenced for here. */
  get muted(): boolean {
    return this.hushed ?? this.v.muted;
  }
  set muted(to: boolean) {
    if (this.hushed === null) this.v.muted = to;
    else {
      // The element says nothing of it.
      this.hushed = to;
      this.changed();
    }
  }
  private hush(): void {
    this.hushed ??= this.v.muted;
    this.v.muted = true;
  }
  private unhush(): void {
    if (this.hushed !== null) this.v.muted = this.hushed;
    this.hushed = null;
  }
  protected get round(): boolean {
    return repeats(this.v.duration);
  }
  get moment(): number {
    const exact = this.slowly || this.standing;
    if ((this.peeking || this.chasing) && !exact) return this.aimed;
    if (exact && this.times && this.frame >= 0) return frameStart(this.times, this.frame);
    return exact && this.any ? this.named : this.v.currentTime;
  }

  protected read(): Promise<FrameTimes | null> {
    return readFrameTimes(this.v.currentSrc || this.v.src, this.reading.signal);
  }
  protected override known(): void {
    if (this.times && this.any) this.frame = frameAt(this.times, this.named);
  }

  /** To another time, in seconds. Every seek goes this way. */
  private goTo(time: number): void {
    this.aimed = time;
    this.trip++;
    this.v.currentTime = time;
    this.lookAfter(STUCK_MS);
  }

  /**
   * The Mac's player reads a film a little ahead and then rests. While it is paused it can miss that a
   * seek needs more than was read: then that seek never ends, nor does any after it. Its picture taken
   * from it and given back in one go, it begins to read anew, where it was to be, and stays paused
   * (docs/notes/shell-and-webkit.md). A seek that is only slow then starts over as well, so each look
   * is twice as late as the one before.
   */
  private lookAfter(ms: number): void {
    this.stuck ??= setTimeout(() => {
      this.stuck = undefined;
      if (this.gone || !this.v.seeking) return;
      if (this.v.paused) this.readAnew();
      if (ms < STUCK_MS * 2 ** (LOOKS - 1)) this.lookAfter(ms * 2);
    }, ms);
  }
  private readAnew(): void {
    const picture = (this.v as WithTracks).videoTracks?.[0];
    if (!picture) return;
    this.anew = true;
    picture.selected = false;
    picture.selected = true;
  }

  private readonly arrived = () => {
    clearTimeout(this.stuck);
    this.stuck = undefined;
    // Asked again meanwhile, it is on its way already.
    if (this.v.seeking) this.lookAfter(STUCK_MS);
    else void this.proveSoon(this.trip);
  };

  /** The frame comes a little after `seeked`; three ticks of the screen are enough for it. */
  private async proveSoon(trip: number): Promise<void> {
    for (let i = 0; i < 3; i++) await tick();
    await this.prove(trip);
  }

  /**
   * A seek can also end and leave the picture that was there. Asked again it shows the right one, and
   * if not, once it has read anew; mostly the first few helps do, and now and then it takes more. It is
   * asked for the very moment it was sent to: another one in the same frame would be told as the time.
   * A step looks after its own frame. The frames' times are read from the file only where the picture is
   * in doubt.
   */
  private async prove(trip: number, waited = false): Promise<void> {
    const { v } = this;
    const over = () =>
      this.gone ||
      trip !== this.trip ||
      !v.paused ||
      v.seeking ||
      !!this.hears ||
      performance.now() >= this.helpedUntil;
    if (over() || Math.abs(this.aimed - this.shown) <= NEAR_S) return;
    const t = await this.know();
    if (!t || over()) return;
    if (Math.abs(frameAt(t, this.shown) - frameAt(t, this.aimed)) <= 1) return;
    const later = this.helps - QUICK_HELPS;
    if (later >= 0 && !waited) return this.proveIn(HELP_AGAIN_MS * 1.5 ** later, trip, true);
    const ask = this.anew || this.helps === 0;
    this.helps++;
    this.anew = false;
    if (ask) return this.goTo(this.aimed);
    if (this.helps === 2) {
      if (await this.playOver(frameAt(t, this.aimed))) return;
      if (over()) return;
    }
    this.readAnew();
    this.proveIn(2 * NAMED_MS, trip);
  }
  private proveIn(ms: number, trip: number, waited = false): void {
    clearTimeout(this.proving);
    this.proving = setTimeout(() => void this.prove(trip, waited), ms);
  }

  /**
   * Where the page holds much memory, or the Mac has little left, WebKit lets go of a video's pictures
   * as it is paused. Each seek ends then as if it had arrived, at once and with the old picture, until
   * the video has played, also when there is room again (docs/notes/shell-and-webkit.md). So it plays
   * over the beginning of the frame, slowly and without a sound, and stops as soon as that one is
   * named. True once it is; its clock then stands where it was sent to.
   */
  private async playOver(i: number): Promise<boolean> {
    const { v, turn, trip } = this;
    const t = this.times;
    if (!t) return false;
    const from = frameStart(t, i);
    const lasts = frameEnd(t, i) - from;
    const most = FilmReel.blind ? OVERS : FIRST_OVERS;
    for (let n = 0; n < most; n++) {
      const there = await new Promise<boolean>((done) => {
        // All of it in one go: who ends this may play the video in the same breath.
        const finish = (is: boolean) => {
          clearTimeout(timer);
          this.hears = null;
          this.stop = null;
          this.peeking = false;
          v.pause();
          v.playbackRate = 1;
          this.unhush();
          done(is);
        };
        const timer = setTimeout(() => finish(false), OVER_MS);
        this.stop = () => finish(false);
        this.hears = (seen) => {
          if (seen === i) finish(true);
          // Gone past it. Until it has arrived, the old picture may still be named.
          else if (seen > i && !v.seeking) finish(false);
        };
        this.peeking = true;
        this.hush();
        v.playbackRate = Math.min(0.5, Math.max(0.0625, lasts / OVER_S));
        const start = Math.max(0, from - Math.min(HAIR_S, lasts / 4));
        // Played at its end, it would begin with its first frame.
        if (v.ended) v.currentTime = start;
        v.play().catch(() => {});
        v.currentTime = start;
      });
      const stays = there && (await this.stays(i));
      if (this.gone || turn !== this.turn || trip !== this.trip) return false;
      if (!stays) {
        // On its way still, it would never arrive (`lookAfter`).
        if (v.seeking) this.readAnew();
        continue;
      }
      FilmReel.blind = true;
      v.currentTime = this.aimed;
      return true;
    }
    FilmReel.blind = false;
    v.currentTime = this.aimed;
    return false;
  }

  /** Whether it has stopped on this frame. A pause can come too late for the next one, which is then
   * what stays, with this one's number beside it. */
  private stays(i: number): Promise<boolean> {
    return new Promise((done) => {
      const finish = (is: boolean) => {
        clearTimeout(timer);
        this.hears = null;
        this.stop = null;
        done(is);
      };
      const timer = setTimeout(() => finish(true), STAYS_MS);
      this.stop = () => finish(false);
      this.hears = (seen) => {
        if (seen !== i) finish(false);
      };
    });
  }

  /** Hears of every frame the engine draws. */
  private watch(): void {
    const v = this.v;
    if (!("requestVideoFrameCallback" in v)) return;
    this.watching = v.requestVideoFrameCallback((_, meta) => {
      if (this.gone) return;
      this.watch();
      this.any = true;
      this.named = this.shown = meta.mediaTime;
      // It draws as it should again.
      if (v.paused) FilmReel.blind = false;
      const t = this.times;
      if (!t) {
        this.hears?.(-1);
        return;
      }
      const seen = frameAt(t, meta.mediaTime);
      if (this.hears) this.hears(seen);
      else if (!this.standing) {
        const on = seen !== this.frame;
        this.frame = seen;
        // The picture can go one frame on after a pause, and no event says so.
        if (on && !this.playing) this.changed();
      }
      if (this.stretch && this.playing && !this.slowly)
        this.goesRound(t, this.stretch, seen, meta.mediaTime, meta.expectedDisplayTime);
    });
  }

  // ---------------------------------------------------------------- playing

  protected run(): void {
    const v = this.v;
    this.settled = false;
    this.unhush();
    if (this.speed === 1) {
      this.slowly = false;
      const s = this.stretch;
      const t = this.times;
      if (s && t && (this.frame < s.from || this.frame >= s.to)) this.goTo(this.in(t, s.from));
      // Played to the end, it starts again from the beginning.
      else if (v.ended || (!s && !this.round && t && this.frame === t.at.length - 1)) this.goTo(0);
      v.playbackRate = 1;
      v.play().catch(() => this.changed());
      return;
    }
    v.pause();
    this.slowly = true;
    void this.slow(this.turn);
  }

  protected halt(): void {
    this.slowly = false;
    clearTimeout(this.turning);
    this.turning = undefined;
    this.turnedAt = 0;
    this.settled = false;
    this.v.pause();
    this.unhush();
  }

  /**
   * Slow play. WebKit's own is uneven: at a quarter of 24 a second each frame should stay 167 ms, and
   * stayed 67 to 204. So the frames are asked for one by one, each at a whole tick of the screen.
   */
  private async slow(turn: number): Promise<void> {
    const t = await this.know();
    if (turn !== this.turn || this.gone) return;
    if (!t) return this.slowItself();
    let i = Math.max(0, this.frame);
    const s = this.stretch;
    if ((s && (i < s.from || i > s.to)) || (!s && !this.round && i >= t.at.length - 1)) {
      i = s?.from ?? 0;
      await this.show(i);
    }
    let last = await tick();
    let each = 1000 / 60;
    let due = last + LEAD_MS;
    while (turn === this.turn && !this.gone) {
      due += ((frameEnd(t, i) - frameStart(t, i)) * 1000) / this.speed;
      const lead = Math.ceil(LEAD_MS / each) * each;
      for (;;) {
        const now = await tick();
        if (turn !== this.turn || this.gone) return;
        // Ticks left out by a busy page are not how long one is.
        const gap = now - last;
        last = now;
        if (gap > 4 && gap < each * 1.5) each += (gap - each) / 8;
        if (now >= due - lead + each / 2) break;
      }
      // A page that was not drawn for a while goes on from where it is.
      if (last > due + 250) due = last;
      const next = this.after(i);
      if (next === null) {
        this.slowly = false;
        this.changed();
        return;
      }
      await this.show(next);
      if (turn !== this.turn) return;
      // Each frame played over by itself would come too late.
      if (FilmReel.blind) return this.slowItself();
      i = next;
      this.drew();
    }
  }

  /** The engine's own slow play, in silence as the other is: where frames cannot be asked for. */
  private slowItself(): void {
    const v = this.v;
    this.slowly = false;
    this.settled = false;
    this.hush();
    v.playbackRate = this.speed;
    v.play().catch(() => this.changed());
  }

  /**
   * Back to a stretch's first frame as its last is over. That takes the engine a while, and until it
   * is there it keeps the picture it had when it was asked. So it is asked a little before the end,
   * but not before the last frame is seen; only where frames are very short does that one give way,
   * for one from beyond the stretch, across a cut, would be a flash. `shown` is when the frame that
   * is seen came, on the page's clock, and `at` its time in the video.
   */
  private goesRound(t: FrameTimes, s: Stretch, seen: number, at: number, shown: number): void {
    if (this.turnedAt > 0 && seen < s.to) {
      this.takes += (Math.min(200, Math.max(0, shown - this.turnedAt)) - this.takes) / 2;
      this.turnedAt = 0;
    }
    if (this.turning !== undefined || this.turnedAt > 0) return;
    const lasts = frameEnd(t, s.to) - frameStart(t, s.to);
    const from = lasts < SHORT_S ? s.to - 1 : s.to;
    if (seen < from) return;
    // A timer comes late on a busy Mac: never so close to the end that it could miss it.
    const second = 1000 / this.v.playbackRate;
    const most = (frameEnd(t, s.to) - frameStart(t, from)) * second - UP_MS;
    const lead = Math.min(most, Math.max(this.takes, LATE_MS));
    const wait = shown + (frameEnd(t, s.to) - at) * second - lead - performance.now();
    const { turn } = this;
    this.turning = setTimeout(
      () => {
        this.turning = undefined;
        const now = this.stretch;
        if (turn !== this.turn || !now || this.v.paused) return;
        this.turnedAt = performance.now();
        this.goTo(this.in(t, now.from));
      },
      seen > s.to ? 0 : Math.max(0, wait),
    );
  }

  /** The video came to its end by itself. True where a stretch goes on from its start. */
  ended(): boolean {
    if (this.peeking) return true;
    const t = this.times;
    if (!this.stretch || !t || this.slowly || this.standing) return false;
    clearTimeout(this.turning);
    this.turning = undefined;
    this.goTo(this.in(t, this.stretch.from));
    this.v.play().catch(() => this.changed());
    return true;
  }

  /** Stands on the frame of a moment, or as near to it as the engine goes where no times are known. */
  async standAt(at: number): Promise<void> {
    this.pause();
    const { turn } = this;
    const t = await this.know();
    if (turn !== this.turn || this.gone) return;
    if (t) this.stand(frameAt(t, at));
    else this.goTo(at);
  }

  /** Takes it to another time, by the bar or a key: playing, it plays on from there. A step that is
   * under way would bring it back to its own frame. */
  take(to: number): void {
    const { chasing } = this;
    if (!chasing) this.end();
    this.helpedUntil = performance.now() + HELPED_MS;
    this.helps = 0;
    this.anew = false;
    if (chasing) this.aimed = to;
    else if (FilmReel.blind && this.times && this.v.paused) void this.chase(this.times, to);
    else this.goTo(to);
    this.settled = false;
    // The engine names its frame only once the picture is there, and a step may come before that.
    this.named = to;
    this.any = true;
    if (this.times) this.frame = frameAt(this.times, to);
    if (this.slowly) void this.slow(this.turn);
  }

  /** To one place after the other by playing over, so that pictures come along the way too: dragged
   * along its line, it would otherwise be sent on before any was there. */
  private async chase(t: FrameTimes, first: number): Promise<void> {
    const { turn } = this;
    this.chasing = true;
    this.aimed = first;
    for (;;) {
      const to = this.aimed;
      const i = frameAt(t, to);
      const seen = () => frameAt(t, this.shown) === i;
      // It may draw again by itself, as there is room.
      const there = await this.go(to, NAMED_MS / 2, (is) => is === i, seen);
      if (turn === this.turn && !there) await this.playOver(i);
      if (this.gone || turn !== this.turn) return;
      if (this.aimed === to) break;
    }
    this.chasing = false;
    this.changed();
  }

  // ---------------------------------------------------------------- standing

  private in(t: FrameTimes, i: number, aim: Aim = this.aim): number {
    const from = frameStart(t, i);
    const to = frameEnd(t, i);
    const hair = Math.min(0.001, (to - from) / 4);
    return aim === "middle" ? (from + to) / 2 : aim === "start" ? from + hair : to - hair;
  }

  protected override drop(): void {
    this.chasing = false;
    this.stop?.();
  }

  protected async show(i: number): Promise<void> {
    const t = this.times;
    if (!t || (this.settled && this.frame === i)) return;
    const { turn } = this;
    if (!this.v.paused) this.v.pause();
    const on = (aim: Aim) => {
      this.aim = aim;
      this.frame = i;
      this.settled = true;
    };
    const drawn = this.shown;
    for (const aim of new Set<Aim>([this.aim, "middle", "start", "end"])) {
      const there = await this.seek(this.in(t, i, aim), i);
      if (this.gone || turn !== this.turn) return;
      if (there) return on(aim);
      if (FilmReel.blind) break;
    }
    // Another picture than before says that it draws, and that nothing leads to this one.
    if (this.shown === drawn) {
      const { aim } = this;
      this.aimed = this.in(t, i);
      const there = await this.playOver(i);
      if (this.gone || turn !== this.turn) return;
      if (there) return on(aim);
    }
    // What is seen is what is said, whatever was asked for.
    if (this.any) this.frame = frameAt(t, this.named);
  }

  /** Goes to a time; true once the engine names the frame `i`, false when it names another. */
  private seek(to: number, i: number): Promise<boolean> {
    // Nothing is named where the frame is the one that was there already.
    const there = () => !this.any || (!!this.times && frameAt(this.times, this.named) === i);
    return this.go(to, NAMED_MS, (seen) => seen === i, there);
  }

  /** The time of the frame seen after a seek, or null when it is still the same one. */
  private async look(to: number): Promise<number | null> {
    const was = this.named;
    const other = () => this.named !== was;
    return (await this.go(to, NAMED_MS / 2, other, other)) ? this.named : null;
  }

  /** Seeks, and resolves true as soon as `is` holds of a frame that is named; else, a while after the
   * engine is there, what `last` says. Another one after it, or a new wish, ends it (false). */
  private go(
    to: number,
    patience: number,
    is: (seen: number) => boolean,
    last: () => boolean,
  ): Promise<boolean> {
    const v = this.v;
    this.stop?.();
    return new Promise((done) => {
      const finish = (there: boolean) => {
        clearTimeout(timer);
        v.removeEventListener("seeked", onSeeked);
        this.hears = null;
        this.stop = null;
        done(there);
      };
      let timer = setTimeout(() => finish(false), FilmReel.blind ? BLIND_LOST_MS : LOST_MS);
      const onSeeked = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(last()), patience);
      };
      this.hears = (seen) => {
        if (is(seen)) finish(true);
      };
      this.stop = () => finish(false);
      v.addEventListener("seeked", onSeeked);
      this.goTo(to);
    });
  }

  /** The frame before is the one just before this one's time; the next is felt for. */
  protected async feel(by: 1 | -1): Promise<void> {
    const from = this.any ? this.named : this.v.currentTime;
    if (by < 0) {
      if (from > 0) await this.look(Math.max(0, from - 0.001));
      return;
    }
    const end = Number.isFinite(this.v.duration) ? this.v.duration : from + 1;
    for (let to = from + FEEL; to < Math.min(end, from + 1); to += FEEL) {
      const seen = await this.look(to);
      if (this.gone || (seen !== null && seen > from)) return;
    }
  }

  override close(): void {
    super.close();
    this.reading.abort();
    clearTimeout(this.turning);
    clearTimeout(this.stuck);
    clearTimeout(this.proving);
    this.v.removeEventListener("seeked", this.arrived);
    if (this.watching) this.v.cancelVideoFrameCallback(this.watching);
  }
}

// -------------------------------------------------------- an animated picture

/** Frames kept behind the one that is seen: going back, each is otherwise drawn from the first on. */
const KEPT = 12;
const KEPT_BYTES = 64 * 2 ** 20;

/** Plays an animated picture frame by frame onto a canvas, so a pause keeps its frame. */
export class DrawnReel extends Reel {
  /** It can be decoded, and does not move. */
  still = false;
  private on = false;
  private frames = 0;
  private repeats = 0;
  private lasts = 100;
  private src = "";
  private mime = "";
  private decoder: ImageDecoder | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly kept = new Map<number, VideoFrame>();
  private keeping: Promise<void> | null = null;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, changed: () => void, drew: () => void) {
    super(changed, drew);
    this.canvas = canvas;
  }

  get playing(): boolean {
    return this.on;
  }
  get moment(): number {
    return this.times && this.frame >= 0 ? frameStart(this.times, this.frame) : 0;
  }
  override get count(): number {
    return this.frames;
  }
  protected get round(): boolean {
    return true;
  }

  /** False when the picture cannot be decoded here or is not animated: the image stays. */
  async open(src: string, mime: string): Promise<boolean> {
    if (typeof ImageDecoder === "undefined") return false;
    try {
      if (!(await ImageDecoder.isTypeSupported(mime))) return false;
      this.src = src;
      this.mime = mime;
      const d = await this.decode();
      if (!d) return false;
      this.decoder = d;
      const track = d.tracks.selectedTrack;
      this.still = !!track && (!track.animated || track.frameCount < 2);
      if (this.gone || !track || this.still) return false;
      this.frames = track.frameCount;
      this.repeats = track.repetitionCount;
      await this.draw(0);
      // They do for the bar and a step until the real ones have been read.
      this.times = evenly(this.frames, this.lasts / 1000);
      return !this.gone;
    } catch {
      return false;
    }
  }

  private async decode(): Promise<ImageDecoder | null> {
    const res = await fetch(this.src);
    if (!res.ok || !res.body || this.gone) return null;
    const d = new ImageDecoder({ data: res.body, type: this.mime });
    await d.completed;
    return d;
  }

  /** How long each frame stays, which only a frame itself says: gone through once, by a decoder of
   * their own, so that the one that plays is not taken back and forth. */
  protected async read(): Promise<FrameTimes | null> {
    const at = new Float64Array(this.frames);
    let end = 0;
    let d: ImageDecoder | null = null;
    try {
      d = await this.decode();
      for (let i = 0; d && i < this.frames; i++) {
        if (this.gone) return null;
        const { image } = await d.decode({ frameIndex: i });
        at[i] = end;
        end += stays(image) / 1000;
        image.close();
      }
    } catch {
      d = null;
    }
    d?.close();
    return d ? { at, end } : evenly(this.frames, this.lasts / 1000);
  }

  private paint(i: number, image: VideoFrame): void {
    const c = this.canvas;
    if (c.width !== image.displayWidth) c.width = image.displayWidth;
    if (c.height !== image.displayHeight) c.height = image.displayHeight;
    const g = c.getContext("2d");
    // A clear one is not drawn over the last.
    g?.clearRect(0, 0, c.width, c.height);
    g?.drawImage(image, 0, 0);
    this.frame = i;
    this.lasts = stays(image);
  }

  /** Draws a frame, unless something else is wished for by the time it is there: a pause keeps the
   * frame it stopped on. */
  private async draw(i: number): Promise<void> {
    const { turn } = this;
    const { image } = (await this.decoder?.decode({ frameIndex: i })) ?? {};
    if (!image) return;
    if (!this.gone && turn === this.turn) this.paint(i, image);
    image.close();
  }

  protected run(): void {
    this.on = true;
    this.forget();
    const { turn } = this;
    const s = this.stretch;
    let i = this.frame;
    // Played to its last repeat, it starts again from the beginning.
    if (s ? i < s.from || i > s.to : i === this.frames - 1 && this.repeats !== Infinity)
      i = (s?.from ?? 0) - 1;
    let rounds = 0;
    const next = (wait: number) => {
      this.timer = setTimeout(async () => {
        let to = i + 1;
        if (i >= (this.stretch?.to ?? this.frames - 1)) {
          // How many times it repeats after the first play. A stretch goes round without end.
          if (!this.stretch && ++rounds > this.repeats) return this.pause();
          to = this.stretch?.from ?? 0;
        }
        await this.draw(to);
        if (turn !== this.turn || this.gone) return;
        i = to;
        this.drew();
        next(this.lasts / this.speed);
      }, wait);
    };
    next(i === this.frame ? this.lasts / this.speed : 0);
  }

  protected halt(): void {
    this.on = false;
    clearTimeout(this.timer);
  }

  protected async show(i: number): Promise<void> {
    if (i === this.frame) return;
    // The next one is drawn as quickly as any; one before is kept, or fetched with those before it.
    if (i > this.frame || i === 0) await this.draw(i);
    else {
      const { turn } = this;
      if (!this.kept.has(i)) await this.keep(i);
      if (turn !== this.turn) return;
      const image = this.kept.get(i);
      if (image) this.paint(i, image);
      else await this.draw(i);
      if (!this.kept.has(i - 3) && i > 3) void this.keep(i - 1);
    }
  }

  /** Has the frames up to `i` at hand. */
  private async keep(i: number): Promise<void> {
    await this.keeping;
    if (this.kept.has(i) && this.kept.has(Math.max(0, i - 3))) return;
    const d = this.decoder;
    const { width, height } = this.canvas;
    const most = Math.floor(KEPT_BYTES / Math.max(1, width * height * 4));
    const from = Math.max(0, i - Math.min(KEPT, Math.max(1, most)) + 1);
    const run = async () => {
      for (const [n, image] of this.kept)
        if (n < from || n > i) {
          image.close();
          this.kept.delete(n);
        }
      for (let n = from; d && n <= i && !this.gone; n++) {
        if (this.kept.has(n)) continue;
        const { image } = await d.decode({ frameIndex: n });
        if (this.gone) image.close();
        else this.kept.set(n, image);
      }
    };
    this.keeping = run().catch(() => {});
    await this.keeping;
  }

  private forget(): void {
    for (const image of this.kept.values()) image.close();
    this.kept.clear();
  }

  protected async feel(): Promise<void> {}

  override close(): void {
    super.close();
    this.on = false;
    clearTimeout(this.timer);
    this.forget();
    this.decoder?.close();
    this.decoder = null;
  }
}

/** Browsers treat a delay under 20 ms as 100 ms; so does this. */
function stays(image: VideoFrame): number {
  const ms = (image.duration ?? 0) / 1000;
  return ms >= 20 ? ms : 100;
}

/** Times that do for a bar until the real ones are there. */
const evenly = (count: number, each: number): FrameTimes => ({
  at: Float64Array.from({ length: count }, (_, i) => i * each),
  end: count * each,
});
