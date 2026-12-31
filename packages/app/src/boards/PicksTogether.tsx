// The picks of a show, together and as large as the window lets them be, on the board's own ground:
// each as it was shown, drawn by what draws a cover, and nothing else.
import { type BoardNode, BoardPicture, type BoardView, type Box, type Size } from "@squurl/canvas";
import {
  type CSSProperties,
  type ReactElement,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { BoardDrawing } from "./draw.tsx";
import { pickName } from "./openWords.ts";
import { type Picked, seenIn, standTogether } from "./picks.ts";

/** Free around them all and between two, as shares of the window's shorter side. */
const ROOM = 0.06;
const GAP = 0.025;
const GAP_LEAST = 8;

export function PicksTogether(p: {
  picks: readonly Picked[];
  view: BoardView;
  drawing: BoardDrawing;
  onOpen(pick: Picked): void;
}): ReactElement {
  const { picks, view, drawing } = p;
  const el = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const at = el.current;
    if (!at) return;
    const measure = () => setSize({ w: at.clientWidth, h: at.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(at);
    return () => watch.disconnect();
  }, []);
  const { engine } = view;
  // What others change on the board meanwhile shows here too, and what is gone leaves its place.
  const doc = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.doc,
  );
  const placed = useMemo(() => {
    if (!size) return [];
    const there = picks.flatMap((pick) => {
      const nodes = seenIn(doc, pick);
      return nodes.length > 0 ? [{ pick, nodes }] : [];
    });
    const short = Math.min(size.w, size.h);
    const around = short * ROOM;
    const boxes = standTogether(
      there.map(({ pick }) => ({ w: pick.box.w, h: pick.box.h, zoom: pick.zoom })),
      { w: size.w - 2 * around, h: size.h - 2 * around },
      Math.max(GAP_LEAST, short * GAP),
    );
    return there.map((one, i) => {
      const { x, y, w, h } = boxes[i] ?? { x: 0, y: 0, w: 0, h: 0 };
      return { ...one, at: { x: x + around, y: y + around, w, h } };
    });
  }, [size, picks, doc]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of buttons, not of a form's fields.
    <div ref={el} className="sq-board-picks" role="group" aria-label="Picks">
      {placed.map(({ pick, nodes, at }) => (
        <button
          key={pick.key}
          type="button"
          className="sq-unbutton sq-board-pick"
          data-framed={pick.framed || undefined}
          data-whole={pick.id === null || undefined}
          aria-label={pickName(pick.title, pick.step)}
          style={{ left: at.x, top: at.y, width: at.w, height: at.h } as CSSProperties}
          onClick={() => p.onOpen(pick)}
        >
          <Seen pick={pick} nodes={nodes} at={at} view={view} drawing={drawing} />
        </button>
      ))}
    </div>
  );
}

function Seen(p: {
  pick: Picked;
  nodes: readonly BoardNode[];
  at: Box;
  view: BoardView;
  drawing: BoardDrawing;
}): ReactElement {
  const { pick, nodes, view, drawing } = p;
  const { w, h } = p.at;
  const { x, y } = pick.box;
  const zoom = w / pick.box.w;
  const el = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!el.current || !(zoom > 0)) return;
    const picture = new BoardPicture(el.current, {
      draw: drawing.draw,
      size: { w, h },
      viewport: { x: -x * zoom, y: -y * zoom, zoom },
      words: true,
      presented: true,
      small: drawing.small,
      lifted: drawing.lifted,
    });
    const { doc } = view.engine;
    picture.show(
      nodes,
      nodes.flatMap((n) => doc.itemOf(n) ?? []),
    );
    return () => picture.destroy();
  }, [nodes, x, y, w, h, zoom, view, drawing]);
  return <span ref={el} className="sq-board-pick-seen" />;
}
