// The board on its way out as a movie: Present's way from stop to stop, in one of three shapes and at
// one of two paces. It plays small in the panel, so that a choice is seen at once; how long it is and
// about how large is said before it is made.
import { BOARD_MOVIE_SECONDS_MAX } from "@squurl/api/limits";
import type { BoardMoviePace, BoardMovieShape, BoardsLoopsResult } from "@squurl/api/types";
import { boxOf, MOVIE_RATE, Movie, type Size, wordWidths } from "@squurl/canvas";
import { prefersReducedMotion } from "@squurl/tokens";
import { Button, Icon, IconButton, SegmentedControl } from "@squurl/ui";
import { Pause, Play } from "lucide-react";
import { type ReactElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fullName } from "../collections/names.ts";
import type { BoardMovieWanted } from "../host.ts";
import type { BoardDrawing } from "./draw.tsx";
import { type Formatted, GROUNDS, HiddenLine, ROOM, Row, useBoard } from "./exportParts.tsx";
import { makingMovie, movieSize, movieTooLong, outsideFrames, standStill } from "./openWords.ts";
import { SmallMovie } from "./smallMovie.ts";
import type { FileWork } from "./useBoardFile.ts";

const SIZES: Record<BoardMovieShape, Size> = {
  wide: { w: 1920, h: 1080 },
  square: { w: 1080, h: 1080 },
  tall: { w: 1080, h: 1920 },
};
const SHAPES = [
  { value: "wide", label: "Wide" },
  { value: "square", label: "Square" },
  { value: "tall", label: "Tall" },
];
const PACES = [
  { value: "calm", label: "Calm" },
  { value: "quick", label: "Quick" },
];
/** At its end it rests this long, in frames, before it begins again. */
const PAUSE = 1.5 * MOVIE_RATE;

export function MoviePanel(
  p: Formatted & { movie: FileWork<BoardMovieWanted> },
): ReactElement | null {
  const { board, drawing, choice, onChoice, movie: work, client, view } = p;
  const { doc, items, tall, version } = useBoard(p);
  const { engine } = view;

  // How long each file plays is asked of the core: no record says it of an animated picture.
  const [loops, setLoops] = useState<BoardsLoopsResult | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for every other board and file.
  useEffect(() => {
    let on = true;
    const ask = async () => {
      await engine.settled();
      return client.call("boards.loops", { id: board.id });
    };
    ask().then(
      (found) => on && setLoops(found),
      () => on && setLoops((now) => now ?? { loops: [], stands: [] }),
    );
    return () => {
      on = false;
    };
  }, [client, engine, board.id, version]);

  const { shape, pace } = choice;
  const movie = useMemo(() => {
    const seconds = new Map(loops?.loops.map((l) => [l.itemId, l.seconds]));
    return new Movie(doc, {
      size: SIZES[shape],
      pace,
      boxOf: (n) => ({ ...boxOf(n), h: tall.get(n.id) ?? n.h }),
      wide: (texts) => wordWidths(document.body, texts),
      loopOf: (item) => seconds.get(item.id),
    });
  }, [doc, tall, loops, shape, pace]);

  const background = choice.background === "dark" ? "dark" : "light";
  const wanted: BoardMovieWanted = {
    id: board.id,
    background,
    shape,
    pace,
    name: fullName(board),
    version,
  };
  const { letGo } = work;
  useEffect(() => letGo, [letGo]);
  const isEmpty = movie.frames === 0;
  const tooLong = movie.seconds > BOARD_MOVIE_SECONDS_MAX;
  const save = async () => {
    if (!isEmpty && !tooLong && loops && (await work.save(wanted))) p.onClose();
  };
  const stands = loops?.stands.length ?? 0;
  const outside = isEmpty ? 0 : doc.nodes.size - movie.doc.nodes.size;
  const making = work.saving ? work.making : null;
  return (
    <>
      <SmallMoviePlayer
        movie={movie}
        items={items}
        drawing={drawing}
        background={background}
        label={`Movie of ${fullName(board)}`}
      />
      {p.format}
      <Row label="Shape">
        <SegmentedControl
          label="Shape"
          options={SHAPES}
          value={shape}
          onValueChange={(v) => onChoice({ ...choice, shape: v as BoardMovieShape })}
        />
      </Row>
      <Row label="Pace">
        <SegmentedControl
          label="Pace"
          options={PACES}
          value={pace}
          onValueChange={(v) => onChoice({ ...choice, pace: v as BoardMoviePace })}
        />
      </Row>
      <Row label="Background">
        <SegmentedControl
          label="Background"
          options={GROUNDS}
          value={background}
          onValueChange={(v) => onChoice({ ...choice, background: v as typeof background })}
        />
      </Row>
      <div className="sq-board-export-end">
        <p className="sq-board-export-facts">
          <span aria-live="polite">
            {making
              ? makingMovie(making === "begun" ? null : making)
              : isEmpty
                ? "Nothing to show"
                : loops && !tooLong
                  ? movieSize(movie.seconds, movie.bytes)
                  : ""}
          </span>
          {tooLong ? <span>{movieTooLong(movie.seconds, BOARD_MOVIE_SECONDS_MAX)}</span> : null}
          {outside > 0 ? <span>{outsideFrames(outside, "movie")}</span> : null}
          {stands > 0 ? <span>{`${standStill(stands)}.`}</span> : null}
          <HiddenLine nodes={movie.doc.nodes.values()} drawing={drawing} />
        </p>
        {making ? (
          <Button onClick={work.stop}>Stop</Button>
        ) : (
          <Button variant="ink" aria-disabled={work.saving || isEmpty || tooLong} onClick={save}>
            Save…
          </Button>
        )}
      </div>
    </>
  );
}

/** Where it is in the way, whatever the movie's times are. */
interface At {
  /** The place it rests at or goes to. */
  to: number;
  way: boolean;
  /** How far through that stretch. */
  share: number;
}

/** The movie, small. It plays round and round, unless the person wants less motion. */
function SmallMoviePlayer(p: {
  movie: Movie;
  items: ReturnType<typeof useBoard>["items"];
  drawing: BoardDrawing;
  background: "light" | "dark";
  label: string;
}): ReactElement {
  const { movie, items, drawing, background } = p;
  const stage = useRef<HTMLDivElement>(null);
  const shown = useRef<SmallMovie | null>(null);
  const frame = useRef(0);
  const at = useRef<At>({ to: 0, way: false, share: 0 });
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const { w, h } = movie.size;
  const shrink = Math.min(ROOM.w / w, ROOM.h / h);
  const isEmpty = movie.frames === 0;

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || movie.frames === 0) return;
    // A choice is seen where it is made: another shape or pace goes on from the same place.
    const { to, way, share } = at.current;
    const leg = movie.legs.find((l) => l.to === to && (l.way !== null) === way);
    frame.current = leg ? leg.first + Math.floor(share * leg.frames) : 0;
    const small = new SmallMovie(el, { movie, items, drawing, background, shrink });
    shown.current = small;
    small.show(frame.current);
    return () => {
      shown.current = null;
      small.destroy();
    };
  }, [movie, items, drawing, background, shrink]);

  useEffect(() => {
    if (!playing || movie.frames === 0) return;
    let last = performance.now();
    let now = frame.current;
    let id = 0;
    const next = (time: number) => {
      // After a while out of sight it goes on from where it was.
      now += (Math.min(100, Math.max(0, time - last)) / 1000) * MOVIE_RATE;
      last = time;
      if (now >= movie.frames + PAUSE) now = 0;
      frame.current = Math.min(movie.frames - 1, Math.floor(now));
      const leg = movie.legAt(frame.current);
      at.current = {
        to: leg.to,
        way: leg.way !== null,
        share: (frame.current - leg.first) / leg.frames,
      };
      shown.current?.show(frame.current);
      if (stage.current) stage.current.dataset.stop = String(leg.to);
      id = requestAnimationFrame(next);
    };
    id = requestAnimationFrame(next);
    return () => cancelAnimationFrame(id);
  }, [playing, movie]);

  return (
    // As tall in every shape, so that the choices stay under the pointer.
    <div className="sq-board-export-place sq-board-export-movie" style={{ height: ROOM.h }}>
      {isEmpty ? null : (
        <>
          <div
            role="img"
            aria-label={p.label}
            className="sq-board-export-picture"
            data-page
            data-fixed
            style={{ width: w * shrink, height: h * shrink }}
          >
            <div ref={stage} style={{ width: w, height: h, transform: `scale(${shrink})` }} />
          </div>
          <span className="sq-board-export-play" data-paused={!playing || undefined}>
            <IconButton
              label={playing ? "Pause" : "Play"}
              tone="on-glass"
              size={28}
              onClick={() => setPlaying(!playing)}
            >
              <Icon icon={playing ? Pause : Play} size={14} />
            </IconButton>
          </span>
        </>
      )}
    </div>
  );
}
