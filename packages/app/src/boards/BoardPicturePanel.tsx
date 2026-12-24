// The board as a picture to take out of the app: all of it or one frame, at a size, on a ground.
// What the panel shows is the picture itself, laid out by the code that draws the file and made
// small, so a choice is seen at once and what is seen is what comes out. It is a handle too: from
// here the picture is dragged into another app, as it can be saved or copied.
import type { Board, BoardBackground, ItemID, NodeID } from "@squurl/api/types";
import { BoardPicture, type BoardView, type Still, wordHeights } from "@squurl/canvas";
import {
  Button,
  Icon,
  Menu,
  MenuContent,
  MenuTrigger,
  PopoverContent,
  SegmentedControl,
} from "@squurl/ui";
import { ChevronDown } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { fullName } from "../collections/names.ts";
import type { BoardPictureOut, BoardPictureWanted } from "../host.ts";
import { useEvent } from "../shell/hooks.ts";
import { errorText } from "../shell/messages.ts";
import type { Toast } from "../shell/useUndoLog.ts";
import { Choice } from "./BarParts.tsx";
import type { BoardDrawing } from "./draw.tsx";
import { missingInPicture, pictureSize } from "./openWords.ts";
import { itemsAtRest, setGround } from "./still.ts";
import { type FrameChoice, frameChoices, pictureSizes } from "./stillChoices.ts";

/** The most room the small picture takes. */
const ROOM = { w: 320, h: 240 };
/** Its place is never lower than this (boards.css). */
const LEAST = 96;
/** A pointer resting here this long wants something: the file is drawn ahead of it. */
const NEAR_MS = 150;
const DRAG_PX = 4;
const COPIED_MS = 2000;
/** So many letters of frames' titles stand side by side; more go in a menu. */
const SEGMENTS_MOST = 12;
const WHOLE = "board";

/** What was chosen last on this board, kept while it is open. */
export interface PictureChoice {
  frameId: NodeID | null;
  size: number;
  background: BoardBackground;
}

export interface BoardPicturePanelProps {
  view: BoardView;
  board: Board;
  drawing: BoardDrawing;
  isMissing(id: ItemID): boolean;
  out: BoardPictureOut;
  choice: PictureChoice;
  onChoice(choice: PictureChoice): void;
  onClose(): void;
  toast: Toast;
}

type Doing = "copy" | "save" | "drag";
const SAID: Record<Doing, string> = { copy: "copy", save: "save", drag: "drag out" };
const BACKGROUNDS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "none", label: "None" },
];

/** The panel in its popover; what opens it is the caller's. */
export function BoardPicturePopover(
  p: BoardPicturePanelProps & { anchor(): Element | null; finalFocus(): HTMLElement },
): ReactElement {
  const { anchor, finalFocus, ...panel } = p;
  return (
    <PopoverContent align="end" className="sq-board-export" anchor={anchor} finalFocus={finalFocus}>
      <BoardPicturePanel {...panel} />
    </PopoverContent>
  );
}

export function BoardPicturePanel(p: BoardPicturePanelProps): ReactElement | null {
  const { view, board, drawing, isMissing, out, choice, onChoice, toast } = p;
  const { engine } = view;
  const doc = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.doc,
  );
  // Another number for every record or file that has come or gone.
  const files = useSyncExternalStore(drawing.subscribe, () => drawing.version);
  const nodes = useMemo(() => [...doc.nodes.values()], [doc.nodes]);
  const items = useMemo(() => itemsAtRest(doc.items.values()), [doc.items]);
  const frames = useMemo(() => frameChoices(nodes, fullName(board)), [nodes, board]);
  const frame = frames.find((f) => f.id === choice.frameId) ?? null;
  // Words are as tall as they are drawn, which their boxes on the board may not say yet.
  const tall = useMemo(() => wordHeights(document.body, nodes), [nodes]);
  const sizes = useMemo(() => pictureSizes(nodes, frame?.id, tall), [nodes, frame, tall]);
  const size = sizes.findLast((s) => s.offered && s.size <= choice.size) ?? sizes[0];
  const missing = useMemo(() => {
    const ids = new Set(size?.still.nodes.flatMap((n) => n.item?.itemId ?? []));
    return files >= 0 ? [...ids].filter(isMissing).length : 0;
  }, [size, files, isMissing]);

  const version = useVersion([nodes, items, files]);
  const wanted: BoardPictureWanted | null = size
    ? {
        id: board.id,
        ...(frame ? { frameId: frame.id } : {}),
        scale: size.size,
        background: choice.background,
        name: frame?.fileName ?? fullName(board),
        version,
      }
    : null;

  // ------------------------------------------------------------------ out

  const [doing, setDoing] = useState<Doing | null>(null);
  const [making, setMaking] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  // The picture being made or made last: whatever is done with it waits for the same one.
  const last = useRef<{ picture: string; made: Promise<void>; done: boolean } | null>(null);
  const make = (wanted: BoardPictureWanted) => {
    const picture = JSON.stringify(wanted);
    if (last.current?.picture === picture) return last.current;
    const made = out.ready(wanted).then(
      () => {
        it.done = true;
      },
      () => {
        // The next to ask tries again; whoever does something with it hears why.
        if (last.current === it) last.current = null;
      },
    );
    const it = { picture, made, done: false };
    last.current = it;
    return it;
  };
  const run = async (what: Doing, act: (picture: BoardPictureWanted) => Promise<void>) => {
    if (doing || !wanted) return;
    setDoing(what);
    setMaking(!last.current?.done || last.current.picture !== JSON.stringify(wanted));
    setCopied(false);
    try {
      // The core draws what it has: what was just moved has to be there first.
      await engine.settled();
      // Once it is made, the Mac's save panel may still be open or the drag under way.
      let over = false;
      void make(wanted).made.then(() => over || setMaking(false));
      await act(wanted).finally(() => {
        over = true;
      });
    } catch (e) {
      toast(`Could not ${SAID[what]} the picture: ${errorText(e)}`);
    } finally {
      setDoing(null);
      setMaking(false);
    }
  };
  const copy = () =>
    run("copy", async (picture) => {
      await out.copy(picture);
      setCopied(true);
    });
  const save = () =>
    run("save", async (picture) => {
      if (!(await out.save(picture))) return;
      toast("Saved the picture");
      p.onClose();
    });
  const drag = (grab: { x: number; y: number }) =>
    run("drag", async (picture) => {
      await out.dragOut(picture, grab);
    });

  // Drawn ahead once the pointer stays where the picture is taken, and let go of at the end.
  const [near, setNear] = useState(false);
  const wants = JSON.stringify(wanted);
  const ready = useEvent(async () => {
    await engine.settled();
    if (wanted) await make(wanted).made;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for every other picture.
  useEffect(() => {
    if (!near) return;
    const timer = setTimeout(ready, NEAR_MS);
    return () => clearTimeout(timer);
  }, [near, wants, ready]);
  useEffect(() => () => void out.ready(null).catch(() => {}), [out]);

  if (!size) return null;
  const { width, height } = size.still;
  return (
    <>
      <SmallPicture
        still={size.still}
        items={items}
        drawing={drawing}
        background={choice.background}
        frame={frame !== null}
        label={`Picture of ${frame?.title ?? fullName(board)}`}
        held={doing === "drag"}
        onNear={setNear}
        onDrag={drag}
      />
      {frames.length > 0 ? (
        <Row label="Picture of">
          <FramePicker
            frames={frames}
            value={frame}
            onPick={(f) => onChoice({ ...choice, frameId: f?.id ?? null })}
          />
        </Row>
      ) : null}
      <Row label="Size">
        <SegmentedControl
          label="Size"
          options={sizes.map((s) => ({
            value: String(s.size),
            label: `${s.size}×`,
            disabled: !s.offered,
          }))}
          value={String(size.size)}
          onValueChange={(v) => onChoice({ ...choice, size: Number(v) })}
        />
      </Row>
      <Row label="Background">
        <SegmentedControl
          label="Background"
          options={BACKGROUNDS}
          value={choice.background}
          onValueChange={(v) => onChoice({ ...choice, background: v as BoardBackground })}
        />
      </Row>
      <div
        className="sq-board-export-end"
        onPointerEnter={() => setNear(true)}
        onPointerLeave={() => setNear(false)}
      >
        <p className="sq-board-export-facts">
          <span aria-live="polite">
            {making ? "Making the picture…" : pictureSize(width, height)}
          </span>
          {missing > 0 ? <span>{missingInPicture(missing)}</span> : null}
        </p>
        <Button aria-disabled={doing !== null} onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button variant="ink" aria-disabled={doing !== null} onClick={save}>
          Save…
        </Button>
      </div>
    </>
  );
}

function Row(p: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="sq-board-export-row">
      <span aria-hidden="true">{p.label}</span>
      {p.children}
    </div>
  );
}

/** The whole board or one of its frames: side by side while they fit, else in a menu. */
function FramePicker(p: {
  frames: readonly FrameChoice[];
  value: FrameChoice | null;
  onPick(frame: FrameChoice | null): void;
}): ReactElement {
  const { frames, value, onPick } = p;
  // Each of them takes the room of three letters beside its title.
  if (frames.reduce((n, f) => n + f.title.length + 3, -3) <= SEGMENTS_MOST)
    return (
      <SegmentedControl
        label="Picture of"
        options={[
          { value: WHOLE, label: "Whole Board" },
          ...frames.map((f) => ({ value: f.id, label: f.title })),
        ]}
        value={value?.id ?? WHOLE}
        onValueChange={(id) => onPick(frames.find((f) => f.id === id) ?? null)}
      />
    );
  const shown = value?.title ?? "Whole Board";
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="sm" className="sq-board-export-of" aria-label={`Picture of ${shown}`}>
            <span>{shown}</span>
            <Icon icon={ChevronDown} size={14} />
          </Button>
        }
      />
      <MenuContent align="end" label="Picture of" className="sq-board-export-frames">
        <Choice on={value === null} onClick={() => onPick(null)}>
          Whole Board
        </Choice>
        {frames.map((f) => (
          <Choice key={f.id} on={f.id === value?.id} onClick={() => onPick(f)}>
            {f.title}
          </Choice>
        ))}
      </MenuContent>
    </Menu>
  );
}

/** The picture as it comes out, no larger than its place. */
function SmallPicture(p: {
  still: Still;
  items: ReturnType<typeof itemsAtRest>;
  drawing: BoardDrawing;
  background: BoardBackground;
  frame: boolean;
  label: string;
  held: boolean;
  onNear(near: boolean): void;
  onDrag(grab: { x: number; y: number }): void;
}): ReactElement {
  const { still, items, drawing, background, frame } = p;
  const page = useRef<HTMLDivElement>(null);
  const w = still.width / still.density;
  const h = still.height / still.density;
  const shrink = Math.min(1, ROOM.w / w, ROOM.h / h);
  const drawn = useRef<BoardPicture | null>(null);
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const picture = new BoardPicture(el, {
      draw: drawing.draw,
      size: still.size,
      viewport: still.viewport,
      // Files good for what is seen of them here, not for what the file is drawn from.
      density: shrink * (window.devicePixelRatio || 1),
      words: true,
      far: { small: drawing.small, whole: drawing.whole, shown: shrink },
    });
    drawn.current = picture;
    picture.show(still.nodes, items);
    return () => picture.destroy();
  }, [still, items, drawing, shrink]);
  useLayoutEffect(() => {
    if (page.current) setGround(page.current, background, frame);
    drawn.current?.refresh();
  }, [background, frame]);

  const press = useRef<{ x: number; y: number } | null>(null);
  const letGo = () => {
    press.current = null;
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const from = press.current;
    if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_PX) return;
    letGo();
    const r = e.currentTarget.getBoundingClientRect();
    p.onDrag({ x: (from.x - r.left) / r.width, y: (from.y - r.top) / r.height });
  };
  return (
    <div className="sq-board-export-place">
      <div
        role="img"
        aria-label={p.label}
        className="sq-board-export-picture"
        data-bare={background === "none" || undefined}
        data-page={frame || w * shrink < ROOM.w - 1 || h * shrink < LEAST || undefined}
        data-held={p.held || undefined}
        style={{ width: w * shrink, height: h * shrink }}
        onPointerEnter={() => p.onNear(true)}
        onPointerLeave={() => p.onNear(false)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          press.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={onMove}
        onPointerUp={letGo}
        onPointerCancel={letGo}
      >
        <div
          ref={page}
          className="sq-still"
          style={{
            width: still.size.w,
            height: still.size.h,
            transform: shrink < 1 ? `scale(${shrink})` : undefined,
          }}
        />
      </div>
    </div>
  );
}

let versions = 0;
/** Another word each time one of these is another, never one that a panel before it had. */
function useVersion(of: readonly unknown[]): string {
  const now = useRef<{ of: readonly unknown[]; n: number } | null>(null);
  if (!now.current || of.some((v, i) => v !== now.current?.of[i]))
    now.current = { of, n: ++versions };
  return String(now.current.n);
}
