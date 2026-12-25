// A video or an animated picture in the focused view (round 10, board R10-2, option A). The
// media is drawn over the morph's poster, where the stage puts the picture; its controls are
// portalled into the stage's receding controls, so they come and go with the others.
//
// A video plays in a <video> from an address the host serves by byte ranges, so a long one is
// never loaded whole. An animated picture is decoded by the platform (ImageDecoder, off the
// main thread) and its frames drawn to a canvas, so pausing keeps the frame it stopped on.
import { Button, Glass, Icon, IconButton, Tooltip } from "@squurl/ui";
import { FileVideo, Pause, Play, Volume2, VolumeX } from "lucide-react";
import {
  type HTMLAttributes,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { takePlaying } from "../alive.ts";
import { clock, clockOf, playbackKey, repeats, SEEK_STEP, seekTo } from "./playback.ts";
import type { PlayerFile, PlayerKind } from "./player.ts";
import { CANNOT_PLAY, openFileWords } from "./playWords.ts";
import type { Rect } from "./zoom.ts";

export interface PlayerHandle {
  /** A playback key (P, M, Shift-arrows): true when the player took it. */
  key(e: KeyboardEvent): boolean;
  /** What shows the frame that is seen; "still" for a picture that does not move, null while none
   * is, and false where it cannot be played. */
  frame(): HTMLVideoElement | HTMLCanvasElement | "still" | null | false;
  /** To a moment of a video, in seconds, where it stands still. */
  seek(at: number): void;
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
/** A toggle acts once: the second click of a double click and the repeats of a held Return are
 * not more presses. */
const once = (act: () => void) => ({
  onClick: (e: { detail: number }) => {
    if (e.detail > 1) return;
    act();
  },
  onKeyDown: (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" && e.repeat) e.preventDefault();
  },
});

/** A short clip repeats, but only while it plays: held at its end, it would be taken to its start. */
function goesRound(v: HTMLVideoElement): void {
  const on = !v.paused && repeats(v.duration);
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
  });
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  /** It played on its card already, and is seen from the start. */
  const taken = useRef(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const gif = useRef<Loop | null>(null);
  // The track's moving parts, written directly each frame so the capsule is not re-rendered.
  const played = useRef<HTMLDivElement>(null);
  const loaded = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);

  /** A moment asked for before there was a frame: the video opens standing on it. */
  const asked = useRef<number | null>(null);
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
      goesRound(v);
      setS((was) => ({
        ...was,
        playing: !v.paused && !v.ended,
        muted: v.muted,
        volume: v.volume,
        second: Math.floor(v.currentTime),
        length: Number.isFinite(v.duration) ? v.duration : 0,
      }));
    };
    // Opened and not playing: no "pause" says so, and the controls may have receded meanwhile.
    const atRest = () => {
      if (gone) return;
      sync();
      latest.current.wake();
    };
    const onData = () => {
      void show().then(() => {
        if (gone) return;
        // A video opens playing with sound off, unless motion is reduced.
        const to = asked.current;
        asked.current = null;
        if (to !== null) seek(to);
        if (to !== null || reducedMotion()) atRest();
        else v.play().catch(atRest);
      });
    };
    const onPause = () => {
      sync();
      latest.current.wake();
    };
    const onError = () => setFailed(true);
    const listen: [string, () => void][] = [
      ["loadeddata", onData],
      ["play", sync],
      ["pause", onPause],
      ["ended", onPause],
      ["timeupdate", sync],
      ["durationchange", sync],
      ["volumechange", sync],
      ["progress", () => paint(v)],
      // A seek on a paused video may bring no timeupdate (a busy engine), so it syncs itself.
      [
        "seeked",
        () => {
          sync();
          paint(v);
        },
      ],
      ["error", onError],
    ];
    for (const [n, f] of listen) v.addEventListener(n, f);
    if (on) {
      goesRound(v);
      void show().then(() => gone || sync());
    } else {
      v.muted = true;
      v.src = props.src;
    }
    return () => {
      gone = true;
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
    const v = video.current;
    if (!s.playing || !v) return;
    let id = 0;
    const tick = () => {
      paint(v);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [s.playing]);

  const paint = (v: HTMLVideoElement) => {
    const at = ratio(v.currentTime, v.duration);
    const b = v.buffered;
    const got = b.length ? ratio(b.end(b.length - 1), v.duration) : 0;
    if (played.current) played.current.style.transform = `scaleX(${at})`;
    if (knob.current) knob.current.style.transform = `translateX(${at * 100}%)`;
    if (loaded.current) loaded.current.style.transform = `scaleX(${got})`;
  };

  // ------------------------------------------------------- animated picture
  // biome-ignore lint/correctness/useExhaustiveDependencies: one decoder per item and address.
  useEffect(() => {
    const c = canvas.current;
    if (kind !== "animated" || !c) return;
    const loop = new Loop(c, (playing) => {
      setS((was) => ({ ...was, playing }));
      if (!playing) latest.current.wake();
    });
    gif.current = loop;
    void loop.open(props.src, props.mime).then((ok) => {
      if (!ok) return setFailed(true);
      void show().then(() => {
        if (gif.current !== loop) return;
        if (reducedMotion()) latest.current.wake();
        else loop.play();
      });
    });
    return () => {
      gif.current = null;
      loop.close();
    };
  }, [kind, props.src, props.mime]);

  // ---------------------------------------------------------------- actions

  const active = s.shown && !failed;

  // A video that cannot be played says so once the morph has landed (an animated picture keeps
  // its still picture and says nothing); the host names the app that opens it.
  const [said, setSaid] = useState(false);
  const [app, setApp] = useState<string | null | undefined>(undefined);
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
  useEffect(() => {
    latest.current.onHold(active && !s.playing);
    return () => latest.current.onHold(false);
  }, [active, s.playing]);

  const say = (text: string) => latest.current.announce(text);
  const toggle = () => {
    const v = video.current;
    if (kind === "animated") {
      const g = gif.current;
      if (!g) return;
      if (g.playing) g.pause();
      else g.play();
      say(g.playing ? "Playing" : "Paused");
      return;
    }
    if (!v) return;
    if (v.paused || v.ended) {
      // Played to the end, it starts again from the beginning.
      if (v.ended) v.currentTime = 0;
      v.play().catch(() => {});
      say("Playing");
    } else {
      v.pause();
      say("Paused");
    }
  };
  const sound = () => {
    const v = video.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 1;
    say(v.muted ? "Sound off" : "Sound on");
  };
  const seek = (to: number): number | null => {
    const v = video.current;
    if (!v) return null;
    const at = seekTo(to, 0, v.duration);
    goesRound(v);
    v.currentTime = at;
    // The slider says the new time at once; an engine under load may be slow to send seeked.
    setS((was) => ({ ...was, second: Math.floor(at) }));
    if (v.ended || v.paused) paint(v);
    return at;
  };

  useImperativeHandle(
    props.ref,
    (): PlayerHandle => ({
      seek(to) {
        const v = video.current;
        if (!active) {
          asked.current = failed ? null : to;
          return;
        }
        v?.pause();
        const at = seek(to);
        if (v && at !== null) say(clockOf(at, v.duration));
      },
      frame() {
        if (failed) return gif.current?.still ? "still" : false;
        const el = kind === "video" ? video.current : canvas.current;
        return el?.hasAttribute("data-shown") ? el : null;
      },
      key(e) {
        if (!active) return false;
        const k = playbackKey(e, kind);
        if (!k) return false;
        if (k.act === "toggle") toggle();
        else if (k.act === "sound") sound();
        else {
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
  const controls =
    !active || !props.controls ? null : kind === "animated" ? (
      <Glass
        className="sq-focus-loop"
        style={{ left: left + 12, top: bottom - 40 }}
        role="group"
        aria-label="Playback"
        {...props.hold}
      >
        <PlayButton playing={s.playing} onClick={toggle} />
      </Glass>
    ) : (
      <Glass
        className="sq-focus-capsule sq-focus-video"
        style={capsulePlace(left, right, bottom, room)}
        role="group"
        aria-label="Playback"
        {...props.hold}
      >
        <PlayButton playing={s.playing} onClick={toggle} />
        <span className="sq-focus-time">{clock(s.second)}</span>
        <Track
          length={s.length}
          second={s.second}
          video={video}
          parts={{ played, loaded, knob }}
          onSeek={seek}
        />
        <span className="sq-focus-time">{clock(s.length)}</span>
        <Sound muted={s.muted} volume={s.volume} video={video} onToggle={sound} />
      </Glass>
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
        <Button variant="neutral" size="sm" {...once(() => latest.current.file?.open())}>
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

function PlayButton(p: { playing: boolean; onClick(): void }): ReactElement {
  const label = p.playing ? "Pause" : "Play";
  return (
    <Tooltip content={label} keys={["P"]}>
      <IconButton label={label} tone="on-glass" {...once(p.onClick)}>
        <Icon icon={p.playing ? Pause : Play} />
      </IconButton>
    </Tooltip>
  );
}

interface TrackProps {
  length: number;
  second: number;
  video: { current: HTMLVideoElement | null };
  parts: {
    played: Ref<HTMLDivElement>;
    loaded: Ref<HTMLDivElement>;
    knob: Ref<HTMLDivElement>;
  };
  onSeek(to: number): void;
}

/** The scrubber: a slider over the whole length; the time under the pointer shows above it. */
function Track(p: TrackProps): ReactElement {
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef<{ id: number; resume: boolean } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const at = (e: ReactPointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return ratio(e.clientX - box.left, box.width);
  };
  const onDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const v = p.video.current;
    drag.current = { id: e.pointerId, resume: !!v && !v.paused && !v.ended };
    setScrubbing(true);
    v?.pause();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A synthetic pointer cannot be captured.
    }
    p.onSeek(at(e) * p.length);
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const f = at(e);
    setHover(f);
    if (drag.current?.id === e.pointerId) p.onSeek(f * p.length);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    setScrubbing(false);
    if (d?.resume) p.video.current?.play().catch(() => {});
  };
  const onKey = (e: ReactKeyboardEvent) => {
    const v = p.video.current;
    if (!v) return;
    const to: Record<string, number> = {
      // ← and → step items, as everywhere in the view (Shift-← and Shift-→ move 5 seconds).
      ArrowDown: v.currentTime - SEEK_STEP,
      ArrowUp: v.currentTime + SEEK_STEP,
      PageDown: v.currentTime - p.length / 10,
      PageUp: v.currentTime + p.length / 10,
      Home: 0,
      End: p.length,
    };
    const t = to[e.key];
    if (t === undefined) return;
    e.preventDefault();
    p.onSeek(t);
  };
  return (
    <div
      className="sq-focus-track"
      role="slider"
      tabIndex={0}
      aria-label="Time"
      aria-valuemin={0}
      aria-valuemax={Math.floor(p.length)}
      aria-valuenow={p.second}
      aria-valuetext={clockOf(p.second, p.length)}
      data-hover={hover === null ? undefined : ""}
      data-scrubbing={scrubbing ? "" : undefined}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onLostPointerCapture={onUp}
      onPointerLeave={() => setHover(null)}
      onKeyDown={onKey}
    >
      <div className="sq-focus-rail">
        <div ref={p.parts.loaded} className="sq-focus-loaded" />
        <div ref={p.parts.played} className="sq-focus-played" />
      </div>
      <div ref={p.parts.knob} className="sq-focus-at">
        <span className="sq-focus-knob" />
      </div>
      {hover === null ? null : (
        <div className="sq-focus-at" style={{ transform: `translateX(${hover * 100}%)` }}>
          <span className="sq-focus-mark" />
          <Glass className="sq-focus-tip" shape="none" aria-hidden="true">
            {clock(hover * p.length)}
          </Glass>
        </div>
      )}
    </div>
  );
}

/** Sound on and off; hovering it, or focus in it, raises a volume slider above it. */
function Sound(p: {
  muted: boolean;
  volume: number;
  video: { current: HTMLVideoElement | null };
  onToggle(): void;
}): ReactElement {
  const level = p.muted ? 0 : p.volume;
  const set = (x: number) => {
    const v = p.video.current;
    if (!v) return;
    v.volume = Math.min(1, Math.max(0, x));
    v.muted = v.volume === 0;
  };
  const fromPointer = (e: ReactPointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    set(1 - ratio(e.clientY - box.top, box.height));
  };
  return (
    <div className="sq-focus-sound">
      <Tooltip content={p.muted ? "Sound on" : "Sound off"} keys={["M"]}>
        <IconButton label="Sound" tone="on-glass" aria-pressed={!p.muted} {...once(p.onToggle)}>
          <Icon icon={p.muted ? VolumeX : Volume2} />
        </IconButton>
      </Tooltip>
      <Glass className="sq-focus-volume" shape="none">
        <div
          className="sq-focus-volume-track"
          role="slider"
          tabIndex={0}
          aria-label="Volume"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level * 100)}
          aria-valuetext={`${Math.round(level * 100)}%`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // A synthetic pointer cannot be captured.
            }
            fromPointer(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture?.(e.pointerId)) fromPointer(e);
          }}
          onKeyDown={(e) => {
            const by: Record<string, number> = {
              ArrowUp: 0.1,
              ArrowDown: -0.1,
              Home: -1,
              End: 1,
            };
            const d = by[e.key];
            if (d === undefined) return;
            e.preventDefault();
            set(level + d);
          }}
        >
          <div className="sq-focus-volume-fill" style={{ transform: `scaleY(${level})` }} />
        </div>
      </Glass>
    </div>
  );
}

/** An animated picture's frames, decoded by the platform and drawn in turn. */
class Loop {
  playing = false;
  /** It has one frame, which its picture shows. */
  still = false;
  private decoder: ImageDecoder | null = null;
  private frames = 0;
  private repeats = 0;
  private index = 0;
  private delay = 100;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onChange: (playing: boolean) => void,
  ) {}

  /** False when the picture cannot be decoded here or is not animated: the image stays. */
  async open(src: string, mime: string): Promise<boolean> {
    if (typeof ImageDecoder === "undefined") return false;
    try {
      if (!(await ImageDecoder.isTypeSupported(mime))) return false;
      const res = await fetch(src);
      if (!res.ok || !res.body || this.closed) return false;
      const d = new ImageDecoder({ data: res.body, type: mime });
      this.decoder = d;
      await d.completed;
      const track = d.tracks.selectedTrack;
      this.still = !!track && (!track.animated || track.frameCount < 2);
      if (this.closed || !track || this.still) return false;
      this.frames = track.frameCount;
      this.repeats = track.repetitionCount;
      await this.draw(0);
      return !this.closed;
    } catch {
      return false;
    }
  }

  private async draw(i: number): Promise<number> {
    const d = this.decoder;
    if (!d) return 100;
    const { image } = await d.decode({ frameIndex: i });
    if (this.closed) {
      image.close();
      return 100;
    }
    const c = this.canvas;
    if (c.width !== image.displayWidth) c.width = image.displayWidth;
    if (c.height !== image.displayHeight) c.height = image.displayHeight;
    c.getContext("2d")?.drawImage(image, 0, 0);
    const ms = (image.duration ?? 0) / 1000;
    image.close();
    this.index = i;
    // Browsers treat a delay under 20 ms as 100 ms; so does this.
    this.delay = ms >= 20 ? ms : 100;
    return this.delay;
  }

  play(): void {
    if (this.playing || this.closed) return;
    this.playing = true;
    this.onChange(true);
    // Played to its last repeat, it starts again from the beginning.
    if (this.index === this.frames - 1 && this.repeats !== Number.POSITIVE_INFINITY)
      this.index = -1;
    let round = 0;
    const next = async (wait: number) => {
      this.timer = setTimeout(async () => {
        if (!this.playing) return;
        let i = this.index + 1;
        if (i >= this.frames) {
          round++;
          // repetitionCount is how many times it repeats after the first play.
          if (round > this.repeats) return this.pause();
          i = 0;
        }
        const ms = await this.draw(i);
        if (this.playing) void next(ms);
      }, wait);
    };
    void next(this.index < 0 ? 0 : this.delay);
  }

  pause(): void {
    clearTimeout(this.timer);
    if (!this.playing) return;
    this.playing = false;
    this.onChange(false);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.decoder?.close();
    this.decoder = null;
  }
}
