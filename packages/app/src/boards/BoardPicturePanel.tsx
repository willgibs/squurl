// The board on its way out of the app: as a picture, all of it or one frame, at a size, on a ground,
// or as a PDF with a page for each frame. What the panel shows is the picture or the page itself, laid
// out by the code that draws the file and made small, so a choice is seen at once and what is seen is
// what comes out. A picture is a handle too: from here it is dragged into another app, as it can be
// saved or copied.
import { BOARD_PDF_PAGES_MAX } from "@squurl/api/limits";
import type { Board, BoardBackground, ItemID, NodeID } from "@squurl/api/types";
import {
  BoardPicture,
  type BoardView,
  boxOf,
  pagesOf,
  type Still,
  still,
  wordHeights,
} from "@squurl/canvas";
import { screenPixels } from "@squurl/canvas/density";
import {
  Button,
  cleanUntrustedText,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuTrigger,
  PopoverContent,
  SegmentedControl,
  Switch,
} from "@squurl/ui";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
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
import type { BoardPDFWanted, BoardPictureOut, BoardPictureWanted } from "../host.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { useEvent } from "../shell/hooks.ts";
import { errorText } from "../shell/messages.ts";
import type { Toast } from "../shell/useUndoLog.ts";
import { Choice } from "./BarParts.tsx";
import {
  type CreditsPage,
  creditPages,
  creditsGround,
  creditsOf,
  creditsSize,
  creditsTitle,
  drawCredits,
} from "./credits.ts";
import type { BoardDrawing } from "./draw.tsx";
import {
  makingPDF,
  missingInPicture,
  outsideFrames,
  pdfSize,
  pictureSize,
  tooManyPages,
  withoutMaker,
} from "./openWords.ts";
import { itemsAtRest, PAGE_LONGEST, setGround } from "./still.ts";
import { type FrameChoice, frameChoices, pictureSizes } from "./stillChoices.ts";
import { keyOf, type PDFWork } from "./usePDF.ts";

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
  as: "picture" | "pdf";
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
  /** Null where no PDF can be made: then nothing says that one could. */
  pdf: PDFWork | null;
  choice: PictureChoice;
  onChoice(choice: PictureChoice): void;
  onClose(): void;
  toast: Toast;
}

type Doing = "copy" | "save" | "drag";
const SAID: Record<Doing, string> = { copy: "copy", save: "save", drag: "drag out" };
const FORMATS = [
  { value: "picture", label: "Picture" },
  { value: "pdf", label: "PDF" },
];
const GROUNDS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];
const BACKGROUNDS = [...GROUNDS, { value: "none", label: "None" }];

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

export function BoardPicturePanel(p: BoardPicturePanelProps): ReactElement {
  const { choice, onChoice, pdf } = p;
  const format = pdf ? (
    <Row label="Format">
      <SegmentedControl
        label="Format"
        options={FORMATS}
        value={choice.as}
        onValueChange={(v) => onChoice({ ...choice, as: v as PictureChoice["as"] })}
      />
    </Row>
  ) : null;
  return pdf && choice.as === "pdf" ? (
    <PDFPanel {...p} pdf={pdf} format={format} />
  ) : (
    <PicturePanel {...p} format={format} />
  );
}

/** The board as it is now, with another `version` after every change of it or of its files. */
function useBoard({ view, drawing }: BoardPicturePanelProps) {
  const { engine } = view;
  const doc = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.doc,
  );
  // Another number for every record or file that has come or gone.
  const files = useSyncExternalStore(drawing.subscribe, () => drawing.version);
  const nodes = useMemo(() => [...doc.nodes.values()], [doc.nodes]);
  const items = useMemo(() => itemsAtRest(doc.items.values()), [doc.items]);
  // Words are as tall as they are drawn, which their boxes on the board may not say yet.
  const tall = useMemo(() => wordHeights(document.body, nodes), [nodes]);
  const version = useVersion([nodes, items, files]);
  return { doc, nodes, items, tall, files, version };
}

/** Has the file made ahead, by `ready`, once the pointer stays where it is taken. */
function useNear(wants: string, ready: () => void): (near: boolean) => void {
  const [near, setNear] = useState(false);
  const run = useEvent(ready);
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for every other file.
  useEffect(() => {
    if (!near) return;
    const timer = setTimeout(run, NEAR_MS);
    return () => clearTimeout(timer);
  }, [near, wants, run]);
  return setNear;
}

type Formatted = BoardPicturePanelProps & { format: ReactElement | null };

function PicturePanel(p: Formatted): ReactElement | null {
  const { view, board, drawing, isMissing, out, choice, onChoice, toast } = p;
  const { engine } = view;
  const { nodes, items, tall, files, version } = useBoard(p);
  const frames = useMemo(() => frameChoices(nodes, fullName(board)), [nodes, board]);
  const frame = frames.find((f) => f.id === choice.frameId) ?? null;
  const sizes = useMemo(() => pictureSizes(nodes, frame?.id, tall), [nodes, frame, tall]);
  const size = sizes.findLast((s) => s.offered && s.size <= choice.size) ?? sizes[0];
  const missing = useMemo(() => {
    const ids = new Set(size?.still.nodes.flatMap((n) => n.item?.itemId ?? []));
    return files >= 0 ? [...ids].filter(isMissing).length : 0;
  }, [size, files, isMissing]);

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

  const setNear = useNear(JSON.stringify(wanted), async () => {
    await engine.settled();
    if (wanted) await make(wanted).made;
  });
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
      {p.format}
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

function PDFPanel(p: Formatted & { pdf: PDFWork }): ReactElement | null {
  const { board, drawing, choice, onChoice, pdf } = p;
  const { doc, items, tall, files, version } = useBoard(p);
  const [credited, setCredited] = usePreference(PREFERENCES.boardCredits);
  const { pages, outside } = useMemo(
    () => pagesOf(doc, (n) => ({ ...boxOf(n), h: tall.get(n.id) ?? n.h })),
    [doc, tall],
  );
  const said = useMemo(
    () => (files >= 0 && credited ? creditsOf(pages, drawing.record) : null),
    [pages, drawing, files, credited],
  );
  const credits = useMemo(() => {
    const page = said && pages.at(-1);
    const laid =
      page && still(page.nodes, { box: page.box, scale: 1, maxSide: PAGE_LONGEST, tall });
    return laid ? creditPages(document.body, said.list, laid) : [];
  }, [said, pages, tall]);
  const names: (string | null)[] = [
    ...pages.map((page) => page.frame?.id ?? null),
    ...credits.map(creditsTitle),
  ];
  // It begins at the frame that was chosen.
  const [shown, setShown] = useState<string | null>(choice.frameId);
  const at = Math.max(0, names.indexOf(shown));
  const credit = credits[at - pages.length];
  // Just switched on, the credits show as soon as they are laid out.
  const [asked, setAsked] = useState(false);
  const first = credits[0];
  if (asked && first) {
    setAsked(false);
    setShown(creditsTitle(first));
  }
  const page = pages[Math.min(at, pages.length - 1)];
  const laid = useMemo(
    () => page && still(page.nodes, { box: page.box, scale: 1, maxSide: PAGE_LONGEST, tall }),
    [page, tall],
  );
  // As tall as the tallest of them all along, so that the arrows stay under the pointer.
  const tallest = Math.max(
    ...pages.map(({ box }) => (box ? box.h * Math.min(1, ROOM.w / box.w, ROOM.h / box.h) : 0)),
  );
  const background = choice.background === "dark" ? "dark" : "light";
  const wanted: BoardPDFWanted = {
    id: board.id,
    background,
    credits: credits.length > 0,
    name: fullName(board),
    version,
  };
  const key = keyOf(wanted);
  const tooMany = names.length > BOARD_PDF_PAGES_MAX;
  const setNear = useNear(key, () => {
    if (!tooMany) pdf.ready(wanted);
  });
  const { letGo } = pdf;
  useEffect(() => letGo, [letGo]);
  const save = async () => {
    if (!tooMany && (await pdf.save(wanted))) p.onClose();
  };
  if (!page || !laid) return null;
  const count = names.length;
  const title = credit
    ? "Credits"
    : cleanUntrustedText(page.frame?.frame?.title ?? "").trim() ||
      (page.frame ? `Frame ${at + 1}` : fullName(board));
  const flip = (by: number) => {
    const next = names[at + by];
    if (next !== undefined) setShown(next);
  };
  const missing = said ? withoutMaker(said.without, said.of, said.list.length) : "";
  const made = pdf.made?.key === key ? pdf.made.bytes : undefined;
  return (
    <>
      {credit ? (
        <SmallCredits
          page={credit}
          drawing={drawing}
          items={items}
          background={background}
          label={`Page ${at + 1}, ${title}`}
          least={tallest}
        />
      ) : (
        <SmallPicture
          still={laid}
          items={items}
          drawing={drawing}
          background={background}
          frame={page.frame !== null}
          label={`Page ${at + 1}, ${title}`}
          presented
          least={tallest}
        />
      )}
      {p.format}
      {count > 1 ? (
        <Row label={title}>
          <span className="sq-board-export-pages">
            <IconButton
              label="Previous Page"
              size={28}
              aria-disabled={at === 0 || undefined}
              onClick={() => flip(-1)}
            >
              <Icon icon={ChevronLeft} size={14} />
            </IconButton>
            <span role="status">{`${at + 1} of ${count}`}</span>
            <IconButton
              label="Next Page"
              size={28}
              aria-disabled={at === count - 1 || undefined}
              onClick={() => flip(1)}
            >
              <Icon icon={ChevronRight} size={14} />
            </IconButton>
          </span>
        </Row>
      ) : null}
      <Row label="Background">
        <SegmentedControl
          label="Background"
          options={GROUNDS}
          value={background}
          onValueChange={(v) => onChoice({ ...choice, background: v as BoardBackground })}
        />
      </Row>
      <Row label="Credits at the end">
        <Switch
          aria-label="Credits at the end"
          checked={credited}
          onCheckedChange={(on) => {
            setCredited(on);
            // What was asked for is what is seen; without it the pages are where they were.
            setAsked(on);
          }}
        />
      </Row>
      <div
        className="sq-board-export-end"
        onPointerEnter={() => setNear(true)}
        onPointerLeave={() => setNear(false)}
      >
        <p className="sq-board-export-facts">
          <span aria-live="polite">
            {pdf.saving && pdf.making
              ? makingPDF(pdf.making === "begun" ? null : pdf.making)
              : pdfSize(count, made)}
          </span>
          {tooMany ? (
            <span>{tooManyPages(names.length, BOARD_PDF_PAGES_MAX)}</span>
          ) : outside > 0 ? (
            <span>{outsideFrames(outside)}</span>
          ) : null}
          {missing ? <span aria-live="polite">{missing}</span> : null}
        </p>
        {pdf.saving && pdf.making ? (
          <Button onClick={pdf.stop}>Stop</Button>
        ) : (
          <Button variant="ink" aria-disabled={pdf.saving || tooMany} onClick={save}>
            Save…
          </Button>
        )}
      </div>
    </>
  );
}

/** A page of the credits, small, by the code that prints it. */
function SmallCredits(p: {
  page: CreditsPage;
  drawing: BoardDrawing;
  items: ReturnType<typeof itemsAtRest>;
  background: BoardBackground;
  label: string;
  least: number;
}): ReactElement {
  const { page, drawing, items, background } = p;
  const el = useRef<HTMLDivElement>(null);
  const { width, height } = creditsSize(page);
  const shrink = Math.min(1, ROOM.w / width, ROOM.h / height);
  useLayoutEffect(() => {
    const byID = new Map(items.map((item) => [item.id, item]));
    const sheet = el.current?.firstElementChild as HTMLElement | null | undefined;
    if (sheet)
      drawCredits(sheet, page, (id) => {
        const item = byID.get(id);
        return item && drawing.small(item);
      });
  }, [page, drawing, items]);
  useLayoutEffect(() => {
    if (el.current) creditsGround(el.current, background);
  }, [background]);
  return (
    <div
      className="sq-board-export-place"
      style={p.least > LEAST ? { minHeight: p.least } : undefined}
    >
      <div
        role="img"
        aria-label={p.label}
        className="sq-board-export-picture"
        data-page
        data-fixed
        style={{ width: width * shrink, height: height * shrink }}
      >
        <div ref={el} className="sq-still" style={{ width, height, transform: `scale(${shrink})` }}>
          <div />
        </div>
      </div>
    </div>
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
  /** A page of a PDF: as Present shows it, and not to be dragged. */
  presented?: boolean;
  /** Its place is at least so tall. */
  least?: number;
  held?: boolean;
  onNear?(near: boolean): void;
  onDrag?(grab: { x: number; y: number }): void;
}): ReactElement {
  const { still, items, drawing, background, frame, presented = false } = p;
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
      density: shrink * screenPixels(),
      words: true,
      presented,
      far: { small: drawing.small, whole: drawing.whole, shown: shrink },
    });
    drawn.current = picture;
    picture.show(still.nodes, items);
    return () => picture.destroy();
  }, [still, items, drawing, shrink, presented]);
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
    p.onDrag?.({ x: (from.x - r.left) / r.width, y: (from.y - r.top) / r.height });
  };
  return (
    <div
      className="sq-board-export-place"
      style={p.least && p.least > LEAST ? { minHeight: p.least } : undefined}
    >
      <div
        role="img"
        aria-label={p.label}
        className="sq-board-export-picture"
        data-bare={background === "none" || undefined}
        data-page={frame || w * shrink < ROOM.w - 1 || h * shrink < LEAST || undefined}
        data-held={p.held || undefined}
        data-fixed={!p.onDrag || undefined}
        style={{ width: w * shrink, height: h * shrink }}
        onPointerEnter={() => p.onNear?.(true)}
        onPointerLeave={() => p.onNear?.(false)}
        onPointerDown={(e) => {
          if (e.button !== 0 || !p.onDrag) return;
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
