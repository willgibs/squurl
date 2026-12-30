// A video or an animated picture in the focused view. The
// media is drawn over the morph's poster, where the stage puts the picture; its controls are
// portalled into the stage's receding controls, so they come and go with the others.
//
// A video plays in a <video> from an address the host serves by byte ranges, so a long one is
// never loaded whole. An animated picture is decoded by the platform (ImageDecoder, off the
// main thread) and its frames drawn to a canvas, so pausing keeps the frame it stopped on. How
// either moves, frame by frame, is the reel's (reel.ts); the controls are PlayerBar.tsx.
import { Button, Glass, Icon, once } from "@squurl/ui";
import { FileVideo, ImagePlus } from "lucide-react";
import {
  type HTMLAttributes,
  type ReactElement,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { takePlaying } from "../alive.ts";
import type { OpensIn } from "../host.ts";
import { usePaletteCommands } from "../palette/registry.ts";
import { frameAt, frameEnd, frameStart } from "./frameTimes.ts";
import { type BarParts, FrameNumber, numberOf, PlayerBar } from "./PlayerBar.tsx";
import {
  clockOf,
  frameOf,
  lengthOf,
  looksClosely,
  playbackKey,
  repeats,
  type Speed,
  seekTo,
  speedOf,
  toMillisecond,
} from "./playback.ts";
import type { PlayerFile, PlayerKind } from "./player.ts";
import { CANNOT_PLAY, openFileWords } from "./playWords.ts";
import { DrawnReel, FilmReel, type Reel, type Stretch } from "./reel.ts";
import type { Rect } from "./zoom.ts";

export interface PlayerHandle {
  /** A playback key (P, comma, period, S, F, the brackets, M, Shift-arrows), or Escape while a stretch
   * goes round: true when the player took it. */
  key(e: KeyboardEvent): boolean;
  /** Whether it is one of those that look closely at the picture, which the controls stay off. */
  quiet(e: KeyboardEvent): boolean;
  /** What shows the frame that is seen; "still" for a picture that does not move, null while none
   * is, and false where it cannot be played. */
  frame(): HTMLVideoElement | HTMLCanvasElement | "still" | null | false;
  /** To a moment of a video, in seconds, where it stands on its frame. */
  seek(at: number): void;
  /** Stops a video on the frame that is seen, and says its moment as it is stored. Null where there
   * is none to stand on: it is not there yet, cannot be played, or is no video. */
  still(): Promise<number> | null;
}

export interface FocusPlayerProps {
  kind: PlayerKind;
  src: string;
  mime: string;
  /** Where the picture rests, and where it is drawn now (zoomed or moved). */
  base: Rect;
  at: Rect;
  /** The part of the stage the controls may use: left and right edges and the bottom; `start` is
   * where the stage itself begins. */
  room: { start: number; left: number; right: number; bottom: number };
  pixels: boolean;
  /** The tile behind a picture whose own ground is clear, so that its still does not show through. */
  tile?: string | undefined;
  /** The morph is still flying: the media shows once it has landed. */
  busy(): boolean;
  /** The picture that flies: a video taken from its card goes with it. */
  picture(): HTMLElement | null;
  /** The element the controls go in (the stage's receding group). */
  controls: HTMLElement | null;
  /** Pointer handlers that keep the controls while the pointer is on them. */
  hold: HTMLAttributes<HTMLElement>;
  /** Paused: the controls stay. */
  onHold(paused: boolean): void;
  wake(): void;
  announce(text: string): void;
  /** Keeps what `el` shows, a frame `at` seconds in, as a picture; absent where it cannot be. */
  /** Some of what was said of it is of a moment of its own. */
  moments: boolean;
  /** Where it stands on a frame, whether a moment is that frame's; null while it moves. */
  onStand(is: ((at: number) => boolean) | null): void;
  /** It cannot be played. */
  onFail(): void;
  onKeep?: ((el: HTMLVideoElement | HTMLCanvasElement, at: number) => Promise<void>) | undefined;
  /** A video that cannot be played offers to open its file here. */
  file?: PlayerFile | undefined;
  ref?: Ref<PlayerHandle>;
}

const transformFor = (r: Rect, base: Rect) =>
  `translate(${r.x - base.x}px, ${r.y - base.y}px) scale(${r.w / base.w}, ${r.h / base.h})`;
const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const ratio = (x: number, of: number) => (of > 0 ? Math.min(1, Math.max(0, x / of)) : 0);
/** The capsule never gets narrower than this, even on a narrow video. */
const MIN_CAPSULE = 280;
/** S let go sooner than this was tapped. */
const TAP_MS = 250;
/** The small sign goes as long after the last key as the controls do after the pointer. */
const SIGN_MS = 2000;
/** Without the frames' times, a moment so close to where it stands is where it stands. */
const SAME_MOMENT_S = 0.005;
/** The frame is said once the stepping rests. */
const TOLD_MS = 300;

/** A short clip repeats, but only while it plays: held at its end, it would be taken to its start.
 * A stretch of it goes round by itself. */
function goesRound(v: HTMLVideoElement, reel: Reel | null): void {
  const plays = !v.paused && reel?.playing !== false;
  const on = plays && repeats(v.duration) && !reel?.stretch;
  if (v.loop !== on) v.loop = on;
}

/** Moves `el` as the picture is moving now, and stops with it. */
function goWith(el: HTMLElement, picture: HTMLElement | null): void {
  for (const flight of picture?.getAnimations() ?? []) {
    if (!(flight.effect instanceof KeyframeEffect)) continue;
    const own = el.animate(flight.effect.getKeyframes(), flight.effect.getTiming());
    own.currentTime = flight.currentTime;
    const landed = () => own.cancel();
    flight.finished.then(landed, landed);
  }
}

interface State {
  shown: boolean;
  playing: boolean;
  muted: boolean;
  volume: number;
  /** Whole seconds, for the readout. */
  second: number;
  length: number;
  speed: Speed;
  stretch: Stretch | null;
  standing: boolean;
  /** The frame it stands on; while it plays, the bar's number is written without a render. */
  frame: number;
}

export function FocusPlayer(props: FocusPlayerProps): ReactElement | null {
  const { kind } = props;
  const [s, setS] = useState<State>({
    shown: false,
    playing: false,
    muted: true,
    volume: 1,
    second: 0,
    length: 0,
    speed: 1,
    stretch: null,
    standing: false,
    frame: -1,
  });
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  /** It played on its card already, and is seen from the start. */
  const taken = useRef(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const reel = useRef<FilmReel | DrawnReel | null>(null);
  /** It can be decoded, and does not move. */
  const still = useRef(false);
  // The track's moving parts, written directly each frame so the capsule is not re-rendered.
  const played = useRef<HTMLDivElement>(null);
  const loaded = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const number = useRef<HTMLSpanElement>(null);
  const parts: BarParts = { played, loaded, knob, number };

  /** A moment asked for before the video was shown: it opens standing on it. Once `begun`, what is
   * asked for goes to the video itself: the page is drawn a little later than that. */
  const asked = useRef<number | null>(null);
  const begun = useRef(false);
  const shownRef = useRef(false);
  const show = async () => {
    while (latest.current.busy()) await frame();
    shownRef.current = true;
    setS((was) => ({ ...was, shown: true }));
  };

  // ---------------------------------------------------------------- video
  // biome-ignore lint/correctness/useExhaustiveDependencies: one element per item and address.
  useLayoutEffect(() => {
    if (kind !== "video") return;
    const on = takePlaying(props.src);
    const v = on ?? document.createElement("video");
    video.current = v;
    taken.current = on !== null;
    v.className = "sq-focus-media";
    v.playsInline = true;
    v.preload = "auto";
    // The app serves files from an address of their own; a color is picked from its frames.
    if (!on) v.crossOrigin = "anonymous";
    // Moved within one task, a video that plays goes on playing.
    layer.current?.append(v);
    if (on) goWith(v, latest.current.picture());
    const away = () => {
      video.current = null;
      v.remove();
    };
    if (v.canPlayType(props.mime) === "") {
      setFailed(true);
      return away;
    }
    let gone = false;
    const sync = () => {
      goesRound(v, film);
      setS((was) => ({ ...was, ...stateOf(film), muted: film.muted, volume: v.volume }));
      rested(film);
      paint();
    };
    const film = new FilmReel(v, sync, () => drew(film));
    reel.current = film;
    // Opened and not playing: no "pause" says so, and the controls may have receded meanwhile.
    const atRest = () => {
      if (gone) return;
      sync();
      latest.current.wake();
    };
    /** Whether it begins on a moment that was asked for, standing. */
    const begin = (): boolean => {
      const to = asked.current;
      asked.current = null;
      begun.current = true;
      if (to === null) return false;
      void film.standAt(to);
      atRest();
      return true;
    };
    const onData = () => {
      void show().then(() => {
        if (gone || begin()) return;
        // A video opens playing with sound off, unless motion is reduced.
        if (reducedMotion()) atRest();
        else v.play().catch(atRest);
      });
    };
    const onPause = () => {
      sync();
      // Played slowly, or stopped to be looked at, it is no pause: the controls stay off it.
      if (!film.playing && !film.standing) latest.current.wake();
    };
    const onEnded = () => {
      if (!film.ended()) onPause();
    };
    const onError = () => setFailed(true);
    const listen: [string, () => void][] = [
      ["loadeddata", onData],
      ["play", sync],
      ["pause", onPause],
      ["ended", onEnded],
      ["timeupdate", sync],
      ["durationchange", sync],
      ["volumechange", sync],
      ["progress", () => paint()],
      // A seek on a paused video may bring no timeupdate (a busy engine), so it syncs itself.
      ["seeked", sync],
      ["error", onError],
    ];
    for (const [n, f] of listen) v.addEventListener(n, f);
    if (on) {
      goesRound(v, film);
      void show().then(() => gone || begin() || sync());
    } else {
      v.muted = true;
      v.src = props.src;
    }
    return () => {
      gone = true;
      film.close();
      reel.current = null;
      begun.current = false;
      for (const [n, f] of listen) v.removeEventListener(n, f);
      // Leaving stops playback and frees the decoder and the loader.
      v.pause();
      v.removeAttribute("src");
      v.load();
      away();
    };
  }, [kind, props.src, props.mime]);

  // The playhead follows every frame while playing; the rest of the time it moves with events.
  // biome-ignore lint/correctness/useExhaustiveDependencies: paint reads only refs.
  useEffect(() => {
    if (kind !== "video" || !s.playing) return;
    let id = 0;
    const tick = () => {
      paint();
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [s.playing]);

  const paint = () => {
    const r = reel.current;
    if (!r) return;
    const v = video.current;
    const length = lengthNow(r, v);
    const at = ratio(r.moment, length);
    const from = r.stretch && r.times ? ratio(frameStart(r.times, r.stretch.from), length) : 0;
    const b = v?.buffered;
    const got = b?.length ? ratio(b.end(b.length - 1), length) : 0;
    if (played.current)
      played.current.style.transform = `translateX(${from * 100}%) scaleX(${Math.max(0, at - from)})`;
    if (knob.current) knob.current.style.transform = `translateX(${at * 100}%)`;
    if (loaded.current) loaded.current.style.transform = `scaleX(${got})`;
    if (number.current) number.current.textContent = numberOf(r);
  };
  /** A frame drawn by the reel itself, which no event tells: the seconds go on with the frame. */
  const drew = (r: Reel) => {
    const second = Math.floor(r.moment);
    setS((was) => (was.second === second ? was : { ...was, second }));
    paint();
  };
  /** Paused after it played, it brings its controls back; stopped to be looked at, it does not. */
  const hasPlayed = useRef(false);
  const rested = (r: Reel) => {
    if (hasPlayed.current && !r.playing && !r.standing) latest.current.wake();
    hasPlayed.current = r.playing;
  };
  const stateOf = (r: Reel) => ({
    playing: r.playing,
    second: Math.floor(r.moment),
    length: lengthNow(r, video.current),
    speed: r.speed,
    stretch: r.stretch,
    standing: r.standing,
    frame: r.playing ? -1 : r.frame,
  });

  // ------------------------------------------------------- animated picture
  // biome-ignore lint/correctness/useExhaustiveDependencies: one decoder per item and address.
  useEffect(() => {
    const c = canvas.current;
    if (kind !== "animated" || !c) return;
    const sync = () => {
      setS((was) => ({ ...was, ...stateOf(loop) }));
      rested(loop);
      paint();
    };
    const loop = new DrawnReel(c, sync, () => drew(loop));
    reel.current = loop;
    still.current = false;
    void loop.open(props.src, props.mime).then((ok) => {
      still.current = loop.still;
      if (!ok) return setFailed(true);
      void show().then(() => {
        if (reel.current !== loop) return;
        if (reducedMotion()) latest.current.wake();
        else loop.play();
      });
    });
    return () => {
      reel.current = null;
      loop.close();
    };
  }, [kind, props.src, props.mime]);

  // ---------------------------------------------------------------- actions

  const active = s.shown && !failed;

  // A video that cannot be played says so once the morph has landed (an animated picture keeps
  // its still picture and says nothing); the host names the app that opens it.
  const [said, setSaid] = useState(false);
  const [app, setApp] = useState<OpensIn | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per failure; props read late.
  useEffect(() => {
    if (!failed || kind !== "video") return;
    let gone = false;
    void (async () => {
      while (!gone && latest.current.busy()) await frame();
      if (gone) return;
      setSaid(true);
      latest.current.file
        ?.app?.()
        .then((name) => !gone && setApp(name))
        .catch(() => {});
    })();
    return () => {
      gone = true;
    };
  }, [failed]);
  // Paused, the controls stay; stopped to be looked at frame by frame, they go as at any time.
  const paused = active && !s.playing && !s.standing;
  useEffect(() => {
    latest.current.onHold(paused);
    return () => latest.current.onHold(false);
  }, [paused]);

  // The small sign that stands in for the bar while keys are pressed and the controls are away.
  const [sign, setSign] = useState<"frame" | "speed" | null>(null);
  const signs = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showSign = (of: "frame" | "speed", stays = false) => {
    clearTimeout(signs.current);
    setSign(of);
    if (!stays) signs.current = setTimeout(() => setSign(null), SIGN_MS);
  };
  useEffect(() => () => clearTimeout(signs.current), []);

  // Whether a moment is of the frame that is seen is asked of what stands: the frames' times are read
  // for it, which a video that is only paused has not needed yet.
  // biome-ignore lint/correctness/useExhaustiveDependencies: told again as another frame is seen.
  useEffect(() => {
    const r = reel.current;
    if (!r || !active || s.playing) return;
    const { onStand, moments } = latest.current;
    if (moments) void r.know();
    onStand((at) =>
      r.times ? frameAt(r.times, at) === r.frame : Math.abs(at - r.moment) < SAME_MOMENT_S,
    );
    return () => latest.current.onStand(null);
  }, [active, s.playing, s.standing, s.frame, s.second]);
  useEffect(() => {
    if (failed) latest.current.onFail();
  }, [failed]);

  const say = (text: string) => latest.current.announce(text);
  /** Taken to a frame for the sake of something else, which says more than its number. */
  const led = useRef(false);
  // Which frame it is, said once: a held key goes through many.
  useEffect(() => {
    if (!s.standing || s.frame < 0 || led.current) return;
    const t = setTimeout(() => {
      const count = reel.current?.count ?? 0;
      if (count > 0) latest.current.announce(frameOf(s.frame, count));
    }, TOLD_MS);
    return () => clearTimeout(t);
  }, [s.standing, s.frame]);

  const toggle = () => {
    const r = reel.current;
    if (!r) return;
    if (r.playing) r.pause();
    else r.play();
    say(r.playing ? "Playing" : "Paused");
  };
  const step = (by: 1 | -1, held = false) => {
    led.current = false;
    reel.current?.step(by, held);
    showSign("frame");
  };
  const setSpeed = (to: Speed) => {
    reel.current?.setSpeed(to);
    say(speedOf(to).said);
  };
  const mark = (which: "from" | "to") => {
    const r = reel.current;
    r?.mark(which);
    void r?.know().then((t) => {
      const st = r.stretch;
      if (t && st)
        say(
          `Stretch of ${lengthOf(st.to - st.from + 1, frameEnd(t, st.to) - frameStart(t, st.from))}`,
        );
    });
  };

  // Kept as it is seen: where it plays it stops first, and the engine has named the frame.
  const keeping = useRef(false);
  const keep = async () => {
    const r = reel.current;
    if (!r || !latest.current.onKeep || keeping.current) return;
    keeping.current = true;
    try {
      await r.settle();
      const el = kind === "video" ? video.current : canvas.current;
      if (el && reel.current === r) await latest.current.onKeep(el, r.moment);
    } finally {
      keeping.current = false;
    }
  };
  usePaletteCommands([
    {
      id: "focus.keepFrame",
      label: "Keep Frame",
      keywords: ["still", "video", "picture", "grab"],
      icon: ImagePlus,
      available: () => active && !!latest.current.onKeep,
      run: () => void keep(),
    },
  ]);

  // S plays slowly while it is down; tapped, it stays so.
  const down = useRef<{ at: number; key: string } | null>(null);
  const slow = (e: KeyboardEvent) => {
    const r = reel.current;
    if (!r || e.repeat || down.current) return;
    down.current = { at: performance.now(), key: e.code };
    r.press();
    showSign("speed", true);
    say(speedOf(r.speed).said);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: reads refs only.
  useEffect(() => {
    const up = (e: Event) => {
      const d = down.current;
      if (!d || (e instanceof KeyboardEvent && e.code !== d.key)) return;
      down.current = null;
      const tapped = e.type === "keyup" && performance.now() - d.at < TAP_MS;
      reel.current?.release(tapped);
      setSign(null);
      if (tapped) showSign("speed");
    };
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", up);
    };
  }, []);

  const sound = () => {
    const v = video.current;
    const r = reel.current;
    if (!v || !(r instanceof FilmReel)) return;
    r.muted = !r.muted;
    if (!r.muted && v.volume === 0) v.volume = 1;
    say(r.muted ? "Sound off" : "Sound on");
  };
  const seek = (to: number): number | null => {
    const r = reel.current;
    // An animated picture is stood on the frame of that moment.
    if (r instanceof DrawnReel && r.times) {
      r.stand(frameAt(r.times, to));
      return to;
    }
    const v = video.current;
    if (!v || !(r instanceof FilmReel)) return null;
    const at = seekTo(to, 0, v.duration);
    goesRound(v, r);
    r.take(at);
    // The slider says the new time at once; an engine under load may be slow to send seeked.
    setS((was) => ({ ...was, second: Math.floor(at) }));
    if (v.ended || v.paused) paint();
    return at;
  };

  useImperativeHandle(
    props.ref,
    (): PlayerHandle => ({
      seek(to) {
        led.current = true;
        const r = reel.current;
        if (failed) return;
        if (!begun.current) asked.current = to;
        else if (r instanceof FilmReel) void r.standAt(to);
      },
      still() {
        const r = reel.current;
        if (!active || !(r instanceof FilmReel)) return null;
        led.current = true;
        return r.settle().then(() => toMillisecond(r.moment));
      },
      frame() {
        if (failed) return still.current ? "still" : false;
        const el = kind === "video" ? video.current : canvas.current;
        return el?.hasAttribute("data-shown") ? el : null;
      },
      quiet: (e) => active && looksClosely(e, kind),
      key(e) {
        if (!active) return false;
        if (e.key === "Escape" && reel.current?.stretch) {
          reel.current.setStretch(null);
          say("The stretch is gone");
          return true;
        }
        const k = playbackKey(e, kind);
        if (!k) return false;
        if (k.act === "toggle") toggle();
        else if (k.act === "sound") sound();
        else if (k.act === "step") step(k.by, e.repeat);
        else if (k.act === "slow") slow(e);
        else if (k.act === "end") mark(k.which);
        else if (k.act === "keep") {
          if (!props.onKeep) return false;
          if (!e.repeat) void keep();
        } else {
          const v = video.current;
          if (!v) return false;
          const at = seek(v.currentTime + k.by);
          if (at !== null) say(clockOf(at, v.duration));
        }
        return true;
      },
    }),
  );

  // ---------------------------------------------------------------- render

  const { base, at } = props;
  // The video is no element of React's, which could not take over one that plays: it is placed here.
  useLayoutEffect(() => {
    const el = kind === "video" ? video.current : canvas.current;
    if (!el) return;
    el.toggleAttribute("data-shown", !failed && (s.shown || taken.current));
    el.toggleAttribute("data-pixels", props.pixels);
    Object.assign(el.style, {
      left: `${base.x}px`,
      top: `${base.y}px`,
      width: `${base.w}px`,
      height: `${base.h}px`,
      transform: transformFor(at, base),
    });
  });

  const { room } = props;
  const left = Math.max(at.x, room.left);
  const right = Math.min(at.x + at.w, room.right);
  const bottom = Math.min(at.y + at.h, room.bottom) - 12;
  const place =
    kind === "animated"
      ? { left: left + 12, top: bottom - 40, width: 40 }
      : capsulePlace(left, right, bottom, room);
  const controls =
    !active || !props.controls ? null : (
      <>
        <PlayerBar
          kind={kind}
          playing={s.playing}
          speed={s.speed}
          stretch={s.stretch}
          standing={s.standing}
          times={reel.current?.times}
          length={s.length}
          second={s.second}
          place={place}
          room={right - left - 24}
          parts={parts}
          reel={reel}
          video={video}
          sound={{ muted: s.muted, volume: s.volume, toggle: sound }}
          onToggle={toggle}
          onSeek={seek}
          onSpeed={setSpeed}
          onStep={step}
          onKeep={props.onKeep && (() => void keep())}
          hold={props.hold}
        />
        {sign ? (
          <Glass
            className="sq-focus-sign"
            shape="none"
            aria-hidden="true"
            style={{ left: place.left, top: place.top + 12 }}
          >
            {sign === "speed" ? (
              speedOf(s.speed).text
            ) : (
              <FrameNumber reel={reel} length={s.length} number={null} />
            )}
          </Glass>
        ) : null}
      </>
    );

  const words = openFileWords(!!props.file, app);
  const panel = said ? (
    <Glass
      material="overlay"
      shape="float"
      className="sq-focus-failed"
      // Centered in the room, which ends at the Inspector's left edge while it is over the picture.
      style={{ left: (room.start + room.right) / 2, maxWidth: room.right - room.start - 24 }}
    >
      <div className="sq-focus-failed-said" role="status">
        <Icon icon={FileVideo} size={24} />
        <p className="sq-focus-failed-title">{CANNOT_PLAY}</p>
      </div>
      {words ? (
        <Button variant="neutral" size="sm" onClick={once(() => latest.current.file?.open())}>
          {words}
        </Button>
      ) : null}
    </Glass>
  ) : null;

  return (
    <>
      <div ref={layer} className="sq-focus-media-layer" aria-hidden="true">
        {kind === "video" ? null : (
          <canvas ref={canvas} className="sq-focus-media" style={{ backgroundColor: props.tile }} />
        )}
      </div>
      {controls && props.controls ? createPortal(controls, props.controls) : null}
      {panel && props.controls ? createPortal(panel, props.controls) : null}
    </>
  );
}

/** How long it is, in seconds; 0 while nothing says. */
function lengthNow(r: Reel, v: HTMLVideoElement | null): number {
  if (v && Number.isFinite(v.duration)) return v.duration;
  return r.times?.end ?? 0;
}

function capsulePlace(
  left: number,
  right: number,
  bottom: number,
  room: { start: number; right: number },
) {
  let x = left + 12;
  let w = right - left - 24;
  if (w < MIN_CAPSULE) {
    x -= (MIN_CAPSULE - w) / 2;
    w = MIN_CAPSULE;
    // Widened, it still ends 12 px inside the room (before the Inspector when it is over).
    x = Math.max(room.start + 12, Math.min(x, room.right - 12 - w));
  }
  return { left: Math.round(x), top: Math.round(bottom - 40), width: Math.round(w) };
}
