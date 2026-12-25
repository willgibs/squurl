// The controls of what plays in the focused view (FocusPlayer.tsx): one capsule at the picture's
// foot. With the pointer on it, or while a frame is stood on, it opens upward by one line for looking
// closely: a frame back and on, the length of a stretch, the speed. The line it had does not move.
import { Glass, Icon, IconButton, Tooltip } from "@squurl/ui";
import { ImagePlus, Pause, Play, StepBack, StepForward, Volume2, VolumeX } from "lucide-react";
import {
  type HTMLAttributes,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type FrameTimes, frameAt, frameEnd, frameStart } from "./frameTimes.ts";
import { sliderKey } from "./keys.ts";
import {
  clock,
  clockOf,
  frameOf,
  lengthOf,
  moment,
  SEEK_STEP,
  SPEEDS,
  type Speed,
} from "./playback.ts";
import type { Reel, Stretch } from "./reel.ts";

const ratio = (x: number, of: number) => (of > 0 ? Math.min(1, Math.max(0, x / of)) : 0);

/** A toggle acts once: the second click of a double click and the repeats of a held Return are
 * not more presses. */
export const once = (act: () => void) => ({
  onClick: (e: { detail: number }) => {
    if (e.detail > 1) return;
    act();
  },
  onKeyDown: (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" && e.repeat) e.preventDefault();
  },
});

/** The bar is opened by a pointer that stays, not by one on its way across. */
const OPEN_MS = 90;
const CLOSE_MS = 160;
/** An animated picture's bar is no longer than this when it opens. */
const DRAWN_WIDTH = 320;
/** Narrower than this Keep Frame is its icon alone, and narrower than that the frame its number. */
const WORDS_FROM = 380;
const FRAME_FROM = 316;
/** The height of the bar's own line, and of the one that opens above it (player-bar.css). */
const LOW_LINE = 40;
const OPENED_LINE = 36;
/** From this width on a stretch says how long it is. */
const LENGTH_FROM = 560;
/** What stands beside the track in a video's bar, in px. */
const BESIDE = 180;
/** From so many px a frame, the track marks each. */
const TICK_PX = 6;
/** The ends of a very short stretch still stand so far apart. */
const APART_PX = 10;

/** What the player writes into the bar as it plays, without a render. */
export interface BarParts {
  played: RefObject<HTMLDivElement | null>;
  loaded: RefObject<HTMLDivElement | null>;
  knob: RefObject<HTMLDivElement | null>;
  number: RefObject<HTMLSpanElement | null>;
}

export interface PlayerBarProps {
  kind: "video" | "animated";
  playing: boolean;
  speed: Speed;
  stretch: Stretch | null;
  /** It stands on a frame that was stepped to. */
  standing: boolean;
  times: FrameTimes | null | undefined;
  /** Seconds. */
  length: number;
  second: number;
  place: { left: number; top: number; width: number };
  /** The room to the right of an animated picture's button. */
  room: number;
  parts: BarParts;
  reel: RefObject<Reel | null>;
  video: RefObject<HTMLVideoElement | null>;
  sound: { muted: boolean; volume: number; toggle(): void };
  onToggle(): void;
  onSeek(to: number): void;
  onSpeed(to: Speed): void;
  onStep(by: 1 | -1): void;
  /** Keeps the frame as a picture; absent where it cannot be. */
  onKeep?: (() => void) | undefined;
  /** Something on it is held, or the pointer is there: the controls stay. */
  hold: HTMLAttributes<HTMLElement>;
}

export function PlayerBar(p: PlayerBarProps): ReactElement {
  const [over, setOver] = useState(false);
  const [byKeys, setByKeys] = useState(false);
  const [dragged, setDragged] = useState<"from" | "to" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (to: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOver(to), to ? OPEN_MS : CLOSE_MS);
  };
  const open = over || byKeys || dragged !== null || p.standing || p.speed !== 1;
  const { reel } = p;
  // The frames' times are read when they are first of use.
  useEffect(() => {
    if (open || p.stretch) void reel.current?.know();
  }, [open, p.stretch, reel]);

  // A toast stands clear of the bar (player-bar.css): how far from the window's foot its edges are.
  const { top } = p.place;
  useLayoutEffect(() => {
    const { style } = document.body;
    const low = window.innerHeight - top - LOW_LINE;
    style.setProperty("--focus-bar-low", `${low}px`);
    style.setProperty("--focus-bar-high", `${low + LOW_LINE + (open ? OPENED_LINE : 0)}px`);
  });
  useLayoutEffect(
    () => () => {
      document.body.style.removeProperty("--focus-bar-low");
      document.body.style.removeProperty("--focus-bar-high");
    },
    [],
  );

  const drawn = p.kind === "animated";
  const width = !drawn ? p.place.width : open ? Math.min(DRAWN_WIDTH, p.room) : 40;
  const low = drawn && !open;
  return (
    <Glass
      className={`sq-focus-capsule sq-focus-bar ${drawn ? "sq-focus-loop" : "sq-focus-video"}`}
      style={{ left: p.place.left, top: p.place.top, width }}
      data-open={open || undefined}
      role="group"
      aria-label="Playback"
      onPointerEnter={(e) => {
        p.hold.onPointerEnter?.(e);
        later(true);
      }}
      onPointerLeave={(e) => {
        p.hold.onPointerLeave?.(e);
        later(false);
      }}
      onFocus={(e) => setByKeys(e.target.matches(":focus-visible"))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setByKeys(false);
      }}
    >
      {open ? <Closely {...p} width={width} /> : null}
      <div className="sq-focus-low">
        <PlayButton playing={p.playing} onClick={p.onToggle} />
        {low ? null : (
          <>
            <span className="sq-focus-time">{clock(p.second)}</span>
            <Line {...p} open={open} width={width} dragged={dragged} onDragged={setDragged} />
            <span className="sq-focus-time">{clock(p.length)}</span>
            {drawn ? null : <Sound {...p.sound} video={p.video} />}
          </>
        )}
      </div>
    </Glass>
  );
}

/** The line that opens. */
function Closely(p: PlayerBarProps & { width: number }): ReactElement {
  const { times: t, stretch: s } = p;
  const bare = p.width < WORDS_FROM;
  return (
    <div className="sq-focus-closely">
      <Tooltip content="Previous Frame" keys={[","]}>
        <IconButton label="Previous Frame" tone="on-glass" onClick={() => p.onStep(-1)}>
          <Icon icon={StepBack} />
        </IconButton>
      </Tooltip>
      <FrameNumber
        reel={p.reel}
        length={p.length}
        number={p.parts.number}
        bare={p.width < FRAME_FROM}
      />
      <Tooltip content="Next Frame" keys={["."]}>
        <IconButton label="Next Frame" tone="on-glass" onClick={() => p.onStep(1)}>
          <Icon icon={StepForward} />
        </IconButton>
      </Tooltip>
      {p.onKeep && !p.playing ? (
        bare ? (
          <Tooltip content="Keep Frame" keys={["F"]}>
            <IconButton label="Keep Frame" tone="on-glass" {...once(p.onKeep)}>
              <Icon icon={ImagePlus} />
            </IconButton>
          </Tooltip>
        ) : (
          <Tooltip content="Keep Frame" keys={["F"]}>
            <button type="button" className="sq-unbutton sq-focus-seg" {...once(p.onKeep)}>
              <Icon icon={ImagePlus} />
              Keep Frame
            </button>
          </Tooltip>
        )
      ) : null}
      {s && t && p.width >= LENGTH_FROM ? (
        <span className="sq-focus-time sq-focus-long">
          {lengthOf(s.to - s.from + 1, frameEnd(t, s.to) - frameStart(t, s.from))}
        </span>
      ) : null}
      <span className="sq-focus-gap" />
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset's box cannot be laid out in the line. */}
      <div className="sq-focus-speeds" role="group" aria-label="Speed">
        {SPEEDS.map((s) => (
          <button
            key={s.speed}
            type="button"
            className="sq-unbutton sq-focus-seg"
            aria-label={s.name}
            aria-pressed={p.speed === s.speed}
            onClick={() => p.onSpeed(s.speed)}
          >
            {s.text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** What the number reads now: the frame, or the moment in a video whose frames are not known. */
export function numberOf(reel: Reel | null): string {
  if (!reel) return "";
  return reel.count > 0 && reel.frame >= 0
    ? (reel.frame + 1).toLocaleString("en-US")
    : moment(reel.moment);
}

/** The frame that is seen, in the room the last one takes, so that nothing beside it moves. */
export function FrameNumber(p: {
  reel: RefObject<Reel | null>;
  length: number;
  number: Ref<HTMLSpanElement>;
  bare?: boolean;
}): ReactElement {
  const count = p.reel.current?.count ?? 0;
  const most = count > 0 ? count.toLocaleString("en-US") : moment(p.length);
  return (
    <span className="sq-focus-time sq-focus-frame">
      {p.bare || count === 0 ? null : "Frame "}
      <span className="sq-focus-number" data-most={most}>
        <span ref={p.number}>{numberOf(p.reel.current)}</span>
      </span>
    </span>
  );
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

interface LineProps extends PlayerBarProps {
  open: boolean;
  width: number;
  dragged: "from" | "to" | null;
  onDragged(which: "from" | "to" | null): void;
}

/** The track, and the two ends of a stretch over it. */
function Line(p: LineProps): ReactElement {
  const { times: t, stretch, length } = p;
  const wide = Math.max(40, p.width - (p.kind === "video" ? BESIDE : BESIDE - 40));
  const last = t ? t.at.length - 1 : 0;
  const s = stretch ?? { from: 0, to: last };
  const from = t ? ratio(frameStart(t, s.from), length) : 0;
  const to = t ? ratio(frameEnd(t, s.to), length) : 1;
  // The ends of a stretch a few px long stand apart all the same, and leave the knob no room.
  const push = stretch ? Math.max(0, APART_PX - (to - from) * wide) / 2 : 0;
  const ends = t && last > 0 && (p.open || stretch);
  return (
    <div className="sq-focus-line" data-stretch={stretch ? "" : undefined}>
      <Track {...p} from={from} to={to} tight={push > 0} wide={wide} />
      {t && p.open && wide / t.at.length >= TICK_PX ? <Ticks t={t} length={length} /> : null}
      {ends
        ? (["from", "to"] as const).map((which) => (
            <End
              key={which}
              which={which}
              at={which === "from" ? from : to}
              push={push}
              set={stretch !== null}
              s={s}
              t={t}
              {...p}
            />
          ))
        : null}
    </div>
  );
}

/** A mark at the start of each frame. */
function Ticks({ t, length }: { t: FrameTimes; length: number }): ReactElement {
  const d = [...t.at.subarray(1)].map((at) => `M${(1000 * ratio(at, length)).toFixed(2)} 0v3`);
  return (
    <svg
      className="sq-focus-ticks"
      viewBox="0 0 1000 3"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={d.join("")} />
    </svg>
  );
}

interface EndProps extends LineProps {
  which: "from" | "to";
  /** Along the track, from 0 to 1. */
  at: number;
  push: number;
  set: boolean;
  s: Stretch;
  t: FrameTimes;
}

/** One end of the stretch that goes round: dragged, or moved a frame at a time by ↑ and ↓. While it
 * is moved the picture shows the frame it stands at. */
function End(p: EndProps): ReactElement {
  const { which, s, t, reel, length } = p;
  const drag = useRef<{ id: number; off: number; resume: boolean } | null>(null);
  const last = t.at.length - 1;
  const goTo = (i: number) => {
    const to =
      which === "from"
        ? Math.min(Math.max(0, i), s.to - 1)
        : Math.max(Math.min(last, i), s.from + 1);
    reel.current?.setEnd(which, to);
    reel.current?.stand(to);
  };
  const along = (e: ReactPointerEvent<HTMLElement>) => {
    const box = e.currentTarget.parentElement?.getBoundingClientRect();
    return box ? (e.clientX - box.left) / Math.max(1, box.width) : 0;
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    // The nearest place between two frames.
    const time = Math.min(1, Math.max(0, along(e) - d.off)) * length;
    const i = frameAt(t, time);
    const between = time - frameStart(t, i) > (frameEnd(t, i) - frameStart(t, i)) / 2 ? i + 1 : i;
    goTo(which === "from" ? between : between - 1);
  };
  const onUp = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    p.onDragged(null);
    if (d.resume) reel.current?.play();
  };
  const i = s[which];
  return (
    <div
      className="sq-focus-end"
      data-which={which}
      data-set={p.set ? "" : undefined}
      data-held={p.dragged === which ? "" : undefined}
      style={{ left: `calc(${p.at * 100}% ${which === "from" ? "-" : "+"} ${p.push}px)` }}
      role="slider"
      tabIndex={0}
      aria-label={which === "from" ? "Start of the stretch" : "End of the stretch"}
      aria-valuemin={1}
      aria-valuemax={last + 1}
      aria-valuenow={i + 1}
      aria-valuetext={frameOf(i, last + 1)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        drag.current = { id: e.pointerId, off: along(e) - p.at, resume: p.playing };
        p.onDragged(which);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // A synthetic pointer cannot be captured.
        }
        reel.current?.stand(i);
      }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onLostPointerCapture={onUp}
      onKeyDown={(e) => {
        const to: Record<string, number> = {
          ArrowDown: i - 1,
          ArrowUp: i + 1,
          PageDown: i - 10,
          PageUp: i + 10,
          Home: 0,
          End: last,
        };
        const next = to[sliderKey(e.nativeEvent)];
        if (next === undefined) return;
        e.preventDefault();
        goTo(next);
      }}
    >
      {p.dragged === which ? (
        <Glass className="sq-focus-tip" shape="none" aria-hidden="true">
          {moment(which === "from" ? frameStart(t, i) : frameEnd(t, i))}
        </Glass>
      ) : null}
    </div>
  );
}

interface TrackProps extends LineProps {
  from: number;
  to: number;
  tight: boolean;
  wide: number;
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
    drag.current = { id: e.pointerId, resume: p.playing };
    setScrubbing(true);
    if (p.playing) p.reel.current?.pause();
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
    if (d?.resume) p.reel.current?.play();
  };
  const onKey = (e: ReactKeyboardEvent) => {
    const now = p.reel.current?.moment;
    if (now === undefined) return;
    const to: Record<string, number> = {
      // ← and → step items, as everywhere in the view (Shift-← and Shift-→ move 5 seconds).
      ArrowDown: now - SEEK_STEP,
      ArrowUp: now + SEEK_STEP,
      PageDown: now - p.length / 10,
      PageUp: now + p.length / 10,
      Home: 0,
      End: p.length,
    };
    const t = to[sliderKey(e.nativeEvent)];
    if (t === undefined) return;
    e.preventDefault();
    p.onSeek(t);
  };
  // Hundredths only where the pointer can tell them apart.
  const told = p.length / p.wide < 0.1 ? moment : clock;
  const { parts, stretch } = p;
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
        <div ref={parts.loaded} className="sq-focus-loaded" />
        {stretch ? (
          <div
            className="sq-focus-within"
            style={{ left: `${p.from * 100}%`, right: `${100 - p.to * 100}%` }}
          />
        ) : null}
        <div ref={parts.played} className="sq-focus-played" />
      </div>
      <div ref={parts.knob} className="sq-focus-at" hidden={p.tight}>
        <span className="sq-focus-knob" />
      </div>
      {hover === null || p.dragged ? null : (
        <div className="sq-focus-at" style={{ transform: `translateX(${hover * 100}%)` }}>
          <span className="sq-focus-mark" />
          <Glass className="sq-focus-tip" shape="none" aria-hidden="true">
            {told(hover * p.length)}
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
  video: RefObject<HTMLVideoElement | null>;
  toggle(): void;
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
        <IconButton label="Sound" tone="on-glass" aria-pressed={!p.muted} {...once(p.toggle)}>
          <Icon icon={p.muted ? VolumeX : Volume2} />
        </IconButton>
      </Tooltip>
      <Glass className="sq-focus-volume" shape="none">
        <div
          className="sq-focus-volume-track sq-reach"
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
          <div
            className="sq-focus-volume-fill"
            style={{ clipPath: `inset(${(1 - level) * 100}% 0 0 round 2px)` }}
          />
        </div>
      </Glass>
    </div>
  );
}
