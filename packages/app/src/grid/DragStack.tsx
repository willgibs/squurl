// What travels with the pointer while saves are dragged (board R11-5, A): one card's own picture,
// or a fanned stack of up to three with an ink badge that counts them, and the words that say
// what the drop will do. It follows the pointer by writing its own transform; its owner tells it
// where the pointer is, what the words are, and whether it is over the rail (drawn small there).
import {
  type ReactElement,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cardHeight } from "./layout.ts";
import type { DragPicture } from "./MasonryGrid.tsx";
import { roomOn } from "./tile.ts";

export interface DragStackStart {
  pictures: DragPicture[];
  count: number;
  /** Where the pointer holds the top picture, as fractions of its width and height. */
  grab: { x: number; y: number };
  x: number;
  y: number;
  /** The words never start left of this (viewport px). */
  labelFrom(): number;
}

export interface DragStackHandle {
  start(s: DragStackStart): void;
  /** `label` is null over anything that is not a target. */
  move(x: number, y: number, label: string | null, small: boolean): void;
  end(): void;
}

/** Board R11-5 w1, w2: the picture is 150 px wide; w4: 80 px over the rail. */
const WIDE = 150;
const SMALL = 80;
/** Board R11-5 w2: each picture under the top one sits 2 px up and left, turned 4 then -6 degrees. */
const TURN = [0, 4, -6];
/** DERIVED: room between the stack (and its badge) and the words. */
const GAP = 12;
/**
 * Board R11-5 w4, w8: over the rail the stack keeps clear of the row under the pointer, so its
 * name shows: its near edge 26 px below the pointer (27 in w4), or as far above it where there is
 * no room below (24 in w8). The words sit level with that near edge.
 */
const CLEAR = 26;

/** The stack follows the pointer by its own transform, without a render. */
const follow = (el: HTMLElement | null, at: { x: number; y: number }) => {
  if (el) el.style.transform = `translate(${at.x}px, ${at.y}px)`;
};

/** The picture at a width, in its own ratio, as its card shows it. */
const fit = (p: DragPicture, w: number) => ({ w, h: cardHeight(w, p.w, p.h) });

export function DragStack(props: { ref?: Ref<DragStackHandle> }): ReactElement | null {
  const [shown, setShown] = useState<DragStackStart | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [small, setSmall] = useState(false);
  const [x, setX] = useState(0);
  const [below, setBelow] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const at = useRef({ x: 0, y: 0 });
  const started = useRef<DragStackStart | null>(null);

  useLayoutEffect(() => follow(root.current, at.current));
  useImperativeHandle(
    props.ref,
    (): DragStackHandle => ({
      start(s) {
        at.current = { x: s.x, y: s.y };
        started.current = s;
        setShown(s);
        setLabel(null);
        setSmall(false);
        setX(s.x);
      },
      move(px, py, words, over) {
        at.current = { x: px, y: py };
        follow(root.current, at.current);
        setLabel(words);
        setSmall(over);
        const last = started.current?.pictures.at(-1);
        setBelow(!last || py + CLEAR + fit(last, SMALL).h <= window.innerHeight);
        // Only where the words start depends on x; it is read again only while they show.
        if (words !== null) setX(px);
      },
      end() {
        started.current = null;
        setShown(null);
        setLabel(null);
      },
    }),
    [],
  );
  if (!shown) return null;

  const width = small ? SMALL : WIDE;
  const pics = shown.pictures.slice(-3);
  const top = fit(pics[pics.length - 1] as DragPicture, width);
  const left = -shown.grab.x * top.w;
  // In the grid the point held stays under the pointer; over the rail the stack moves off the row.
  const up = !small ? -shown.grab.y * top.h : below ? CLEAR : -CLEAR - top.h;
  const lift = 2 * (pics.length - 1);
  const badge = shown.count > 1;
  const from = Math.max(shown.labelFrom() - x, left + top.w + (badge ? 10 : 0) + GAP);
  return (
    <div ref={root} className="sq-drag" aria-hidden="true">
      {pics.map((p, i) => {
        const k = pics.length - 1 - i;
        const size = fit(p, width);
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: the stack's places are fixed.
            key={i}
            className="sq-drag-picture"
            style={{
              left: left - 2 * k,
              top: up - 2 * k,
              width: size.w,
              height: size.h,
              backgroundColor: p.color || undefined,
              rotate: `${TURN[k] ?? 0}deg`,
            }}
          >
            {p.src ? (
              <img
                className="sq-drag-image"
                src={p.src}
                alt=""
                draggable={false}
                style={roomOn(p.color)}
              />
            ) : null}
          </div>
        );
      })}
      {badge ? (
        // Board R11-5 w2: the badge's left edge sits 18 px in from the top picture's right edge
        // (16 for two), its middle on that picture's top edge.
        <span
          className="sq-drag-count"
          style={{ left: left + top.w - 14 - lift, top: up - 8 - lift }}
        >
          {shown.count.toLocaleString("en-US")}
        </span>
      ) : null}
      {label ? (
        <span
          className="sq-drag-label"
          style={
            small ? { left: from, top: below ? up : up + top.h, translate: "none" } : { left: from }
          }
        >
          {label}
        </span>
      ) : null}
    </div>
  );
}
