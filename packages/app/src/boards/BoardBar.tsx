// The one bar at the foot of an open board. With nothing chosen it holds the tools; with something
// chosen, what can be done with it; while words are typed or chosen, how they look. It is the same
// piece of glass throughout: what it holds changes, its ends move apart or together, and Remove is
// always at its right end.
import type { BoardFace, BoardLayout, BoardTextAlign, BoardTextSize } from "@squurl/api/types";
import { type AlignEdge, type BoardView, FACES, type Tool } from "@squurl/canvas";
import {
  Button,
  Divider,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  ToolbarActions,
  Tooltip,
} from "@squurl/ui";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceBetween,
  Bold,
  ChevronDown,
  Columns3,
  Crop,
  Frame,
  Grid2x2,
  Layers2,
  LayoutTemplate,
  type LucideIcon,
  Maximize2,
  MousePointer2,
  MoveUpRight,
  Palette,
  RotateCcw,
  Rows3,
  SquareMinus,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Type,
  X,
} from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useRef,
  useSyncExternalStore,
} from "react";
import type { BoardAct } from "./BoardControls.tsx";
import { ORDER_ROWS } from "./BoardMenu.tsx";
import { type BarFace, faceOf } from "./bar.ts";
import { type Chosen, chosenOn } from "./chosen.ts";
import { useBarWidth, useFadeAway } from "./useMorph.ts";

export const TOOL_ROWS: readonly (readonly [Tool, string, string, LucideIcon])[] = [
  ["select", "Select", "V", MousePointer2],
  ["text", "Text", "T", Type],
  ["arrow", "Arrow", "L", MoveUpRight],
  ["frame", "Frame", "F", Frame],
  ["color", "Color", "C", Palette],
];
export const TIDY_ROWS: readonly (readonly [BoardLayout, string, string | null, LucideIcon])[] = [
  ["rows", "Rows", "⌃T", Rows3],
  ["columns", "Columns", null, Columns3],
  ["grid", "Grid", null, Grid2x2],
];
export const ALIGN_ROWS: readonly (readonly [AlignEdge, string, LucideIcon])[] = [
  ["left", "Left", AlignStartVertical],
  ["center", "Center", AlignCenterVertical],
  ["right", "Right", AlignEndVertical],
  ["top", "Top", AlignStartHorizontal],
  ["middle", "Middle", AlignCenterHorizontal],
  ["bottom", "Bottom", AlignEndHorizontal],
];
export const SPACE_ROWS: readonly (readonly ["x" | "y", string, LucideIcon])[] = [
  ["x", "Space Evenly Across", AlignHorizontalSpaceBetween],
  ["y", "Space Evenly Down", AlignVerticalSpaceBetween],
];
const FACE_ROWS: readonly (readonly [BoardFace, string])[] = [
  ["sans", "Sans"],
  ["serif", "Serif"],
  ["mono", "Mono"],
];
const SIZE_ROWS: readonly (readonly [BoardTextSize, string, string])[] = [
  ["s", "S", "Small"],
  ["m", "M", "Medium"],
  ["l", "L", "Large"],
  ["xl", "XL", "Extra Large"],
];
const TEXT_ALIGN_ROWS: readonly (readonly [BoardTextAlign, string, LucideIcon])[] = [
  ["left", "Left", TextAlignStart],
  ["center", "Center", TextAlignCenter],
  ["right", "Right", TextAlignEnd],
];

/** The order the words go in for a bar that is too wide, each to its icon or to less. */
const FOLDS: Record<BarFace, readonly string[]> = {
  tools: [],
  chosen: ["remove", "second", "first", "count"],
  words: ["face", "sizes"],
  crop: [],
};

export interface BoardBarProps {
  view: BoardView;
  act: BoardAct;
  onTidy(layout: BoardLayout): void;
  /** Which menu over the board is open, the bar's among them. */
  open: string | null;
  onOpen(menu: string | null): void;
}

export function BoardBar(p: BoardBarProps): ReactElement {
  const { view } = p;
  const { engine } = view;
  const state = useSyncExternalStore(view.subscribe, () => view.state);
  const heard = (fn: () => void) => engine.subscribe(fn);
  const doc = useSyncExternalStore(heard, () => engine.doc);
  const selection = useSyncExternalStore(heard, () => engine.selection);
  const now = { face: faceOf(state, doc, selection), chosen: chosenOn(doc, selection) };
  // While a hand is on the board the bar holds still: a box drawn around ever more things would
  // have it change with each of them.
  const last = useRef(now);
  if (!state.busy) last.current = now;
  const { face, chosen } = last.current;

  const room = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  const ghosts = useRef<HTMLSpanElement>(null);
  const kind = face === "chosen" ? middleOf(chosen) : face;
  const folds = useBarWidth(
    room,
    inside,
    `${face} ${kind} ${chosen.count} ${state.words.face} ${state.words.size}`,
    FOLDS[face].length,
  );
  const folded = (word: string) => {
    const at = FOLDS[face].indexOf(word);
    return at !== -1 && at < folds;
  };
  const menu = (name: string) => ({
    open: p.open === name,
    onOpenChange: (on: boolean) => p.onOpen(on ? name : null),
  });
  // A press on the bar leaves the keys with the board, or with the words that are being typed.
  const back = () => keysOf(view);
  const act: BoardAct = (what) => {
    p.act(what);
    if (what !== "open") back().focus({ preventScroll: true });
  };
  const part = { ghosts, view, back, menu, folded };

  return (
    <div ref={room} className="sq-board-bar">
      <ToolbarActions label={LABELS[face]} className="sq-board-bar-actions">
        <div ref={inside} className="sq-board-bar-inside" data-face={face}>
          {face === "tools" ? (
            <Part key="tools" ghosts={ghosts}>
              <Tools view={view} tool={state.tool} />
            </Part>
          ) : face === "crop" ? (
            <Part key="crop" ghosts={ghosts}>
              <Button variant="quiet" disabled={!state.cropped} onClick={() => view.uncrop()}>
                Whole Picture
              </Button>
              <Divider />
              <Button variant="quiet" onClick={() => view.finish()}>
                Done
              </Button>
            </Part>
          ) : face === "words" ? (
            <Part key="words" ghosts={ghosts}>
              <Words {...part} style={state.words} />
              <Divider />
            </Part>
          ) : (
            <>
              <Part key="count" ghosts={ghosts}>
                <span className="sq-board-count">
                  {chosen.count.toLocaleString()}
                  <span data-folded={folded("count") || undefined}> selected</span>
                </span>
                <Tooltip content="Clear Selection" keys={["Esc"]} side="top">
                  <IconButton label="Clear Selection" size={28} onClick={() => engine.select([])}>
                    <Icon icon={X} size={14} />
                  </IconButton>
                </Tooltip>
                <Divider />
              </Part>
              <Part key={kind} ghosts={ghosts} middle>
                <Middle {...part} chosen={chosen} act={act} onTidy={p.onTidy} />
              </Part>
            </>
          )}
          {face === "chosen" ? (
            <Part key="order" ghosts={ghosts}>
              <OrderMenu {...part} act={act} />
            </Part>
          ) : null}
          {face === "chosen" && chosen.opens ? (
            <Part key="open" ghosts={ghosts}>
              <Tooltip content="Open" keys={["↵"]} side="top">
                <IconButton label="Open" onClick={() => act("open")}>
                  <Icon icon={Maximize2} />
                </IconButton>
              </Tooltip>
            </Part>
          ) : null}
          {face === "chosen" || face === "words" ? (
            <Part key="end" ghosts={ghosts}>
              <Worded
                folded={face === "words" || folded("remove")}
                label="Remove"
                icon={SquareMinus}
                keys={["⌫"]}
                onClick={() => act("remove")}
              />
            </Part>
          ) : null}
        </div>
        <span ref={ghosts} className="sq-board-bar-ghosts" aria-hidden="true" inert />
      </ToolbarActions>
    </div>
  );
}

const LABELS: Record<BarFace, string> = {
  tools: "Tools",
  chosen: "Selection",
  words: "Text",
  crop: "Crop",
};

/** The element that has the keys while a control is pressed: the words being typed, or the board. */
const keysOf = (view: BoardView): HTMLElement =>
  view.root.querySelector<HTMLElement>("[data-editing]") ?? view.root;

/** Which actions stand in the middle: another answer, other buttons there. */
const middleOf = (c: Chosen): string =>
  c.trashed > 0 ? "trashed" : c.only ? (c.crops ? "picture" : c.only) : "several";

/** A part of the bar that comes and goes as one. */
function Part(p: {
  ghosts: RefObject<HTMLElement | null>;
  middle?: boolean;
  children: ReactNode;
}): ReactElement {
  const ref = useFadeAway(p.ghosts);
  return (
    <div ref={ref} className="sq-board-bar-part" data-middle={p.middle || undefined}>
      {p.children}
    </div>
  );
}

interface PartProps {
  view: BoardView;
  /** What gets the keys back when a menu closes. */
  back(): HTMLElement;
  menu(name: string): { open: boolean; onOpenChange(on: boolean): void };
  folded(word: string): boolean;
}

/** A button with its word, or as its icon with the word as its name and in a tooltip. */
function Worded(p: {
  folded: boolean;
  label: string;
  icon: LucideIcon;
  keys?: string[];
  onClick(): void;
}): ReactElement {
  if (!p.folded)
    return (
      <Button variant="quiet" icon={<Icon icon={p.icon} />} onClick={p.onClick}>
        {p.label}
      </Button>
    );
  return (
    <Tooltip content={p.label} side="top" {...(p.keys ? { keys: p.keys } : {})}>
      <IconButton label={p.label} onClick={p.onClick}>
        <Icon icon={p.icon} />
      </IconButton>
    </Tooltip>
  );
}

function Tools({ view, tool }: { view: BoardView; tool: Tool }): ReactElement {
  return (
    <>
      {TOOL_ROWS.map(([id, label, key, icon]) => (
        <Tooltip key={id} content={label} keys={[key]} side="top">
          <button
            type="button"
            className="sq-unbutton sq-board-tool"
            aria-label={label}
            aria-pressed={tool === id}
            onClick={() => view.setTool(id)}
          >
            <Icon icon={icon} />
          </button>
        </Tooltip>
      ))}
    </>
  );
}

function Middle(
  p: PartProps & { chosen: Chosen; act: BoardAct; onTidy(layout: BoardLayout): void },
): ReactElement | null {
  const { chosen: c, act, folded, view } = p;
  const [first, second] = [folded("first"), folded("second")];
  if (c.trashed > 0)
    return (
      <>
        <Worded folded={first} label="Restore" icon={RotateCcw} onClick={() => act("restore")} />
        <Divider />
      </>
    );
  if (c.crops)
    return (
      <>
        <Worded
          folded={first}
          label="Crop"
          icon={Crop}
          keys={["⇧", "↵"]}
          onClick={() => act("crop")}
        />
        <Worded folded={second} label="Colors" icon={Palette} onClick={() => act("colors")} />
        <Divider />
      </>
    );
  const tidy = c.tidies ? <TidyMenu {...p} folded={first} /> : null;
  if (c.only === "frame")
    return (
      <>
        {tidy}
        <Worded folded={second} label="Rename" icon={Type} onClick={() => act("rename")} />
        <Divider />
      </>
    );
  if (c.only) return null;
  return (
    <>
      {tidy}
      {c.aligns ? <AlignMenu {...p} spaces={c.spaces} /> : null}
      {c.frames ? (
        <Worded
          folded={second}
          label="Frame"
          icon={Frame}
          keys={["F", "↵"]}
          onClick={() => view.frameSelection()}
        />
      ) : null}
      <Divider />
    </>
  );
}

function TidyMenu(
  p: Omit<PartProps, "folded"> & { folded: boolean; onTidy(layout: BoardLayout): void },
): ReactElement {
  const button = p.folded ? (
    <IconButton label="Tidy Up">
      <Icon icon={LayoutTemplate} />
    </IconButton>
  ) : (
    <Button variant="quiet" icon={<Icon icon={LayoutTemplate} />}>
      Tidy Up
    </Button>
  );
  return (
    <Menu {...p.menu("tidy")}>
      {p.folded ? (
        <Tooltip content="Tidy Up" side="top">
          <MenuTrigger render={button} />
        </Tooltip>
      ) : (
        <MenuTrigger render={button} />
      )}
      <MenuContent side="top" align="center" sideOffset={14} label="Tidy Up" finalFocus={p.back}>
        {TIDY_ROWS.map(([layout, label, keys, icon]) => (
          <MenuItem
            key={layout}
            icon={<Icon icon={icon} />}
            {...(keys ? { shortcut: keys } : {})}
            onClick={() => p.onTidy(layout)}
          >
            {label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function AlignMenu(p: PartProps & { spaces: boolean }): ReactElement {
  return (
    <Menu {...p.menu("align")}>
      <Tooltip content="Align" side="top">
        <MenuTrigger
          render={
            <IconButton label="Align">
              <Icon icon={AlignStartVertical} />
            </IconButton>
          }
        />
      </Tooltip>
      <MenuContent side="top" align="center" sideOffset={14} label="Align" finalFocus={p.back}>
        {ALIGN_ROWS.map(([edge, label, icon]) => (
          <MenuItem key={edge} icon={<Icon icon={icon} />} onClick={() => p.view.align(edge)}>
            {label}
          </MenuItem>
        ))}
        <MenuSeparator />
        {SPACE_ROWS.map(([axis, label, icon]) => (
          <MenuItem
            key={axis}
            icon={<Icon icon={icon} />}
            disabled={!p.spaces}
            onClick={() => p.view.distribute(axis)}
          >
            {label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function OrderMenu(p: PartProps & { act: BoardAct }): ReactElement {
  return (
    <Menu {...p.menu("order")}>
      <Tooltip content="Order" side="top">
        <MenuTrigger
          render={
            <IconButton label="Order">
              <Icon icon={Layers2} />
            </IconButton>
          }
        />
      </Tooltip>
      <MenuContent side="top" align="center" sideOffset={14} label="Order" finalFocus={p.back}>
        {ORDER_ROWS.map(([step, label, keys]) => (
          <MenuItem key={step} shortcut={keys} onClick={() => p.act(step)}>
            {label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function Words(p: PartProps & { style: BoardView["state"]["words"] }): ReactElement {
  const { view, style, folded } = p;
  const face = FACE_ROWS.find(([id]) => id === style.face) ?? (["sans", "Sans"] as const);
  const size = SIZE_ROWS.find(([id]) => id === style.size) ?? (["m", "M", "Medium"] as const);
  const align = TEXT_ALIGN_ROWS.find(([id]) => id === style.align);
  return (
    <>
      <Menu {...p.menu("face")}>
        <MenuTrigger
          render={
            <Button
              variant="quiet"
              className="sq-board-face"
              data-tight={folded("face") || undefined}
              aria-label={`Font: ${face[1]}`}
            >
              <span style={{ fontFamily: FACES[style.face] }}>
                {folded("face") ? "Ag" : face[1]}
              </span>
              <Icon icon={ChevronDown} size={14} />
            </Button>
          }
        />
        <MenuContent side="top" align="start" sideOffset={14} label="Font" finalFocus={p.back}>
          {FACE_ROWS.map(([id, label]) => (
            <MenuItem
              key={id}
              checked={style.face === id}
              icon={
                <span className="sq-board-face-mark" style={{ fontFamily: FACES[id] }}>
                  Ag
                </span>
              }
              onClick={() => view.style({ face: id })}
            >
              {label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      <Divider />
      {folded("sizes") ? (
        <Menu {...p.menu("size")}>
          <Tooltip content="Size" side="top">
            <MenuTrigger
              render={
                <Button variant="quiet" className="sq-board-face" aria-label={`Size: ${size[2]}`}>
                  {size[1]}
                  <Icon icon={ChevronDown} size={14} />
                </Button>
              }
            />
          </Tooltip>
          <MenuContent side="top" align="center" sideOffset={14} label="Size" finalFocus={p.back}>
            {SIZE_ROWS.map(([id, , label]) => (
              <MenuItem
                key={id}
                checked={style.size === id}
                onClick={() => view.style({ size: id })}
              >
                {label}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      ) : (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame.
        <span
          role="group"
          aria-label="Size"
          className="sq-board-sizes"
          data-tight={folded("face") || undefined}
        >
          {SIZE_ROWS.map(([id, letter, label]) => (
            <button
              key={id}
              type="button"
              className="sq-unbutton sq-board-tool"
              aria-label={label}
              aria-pressed={style.size === id}
              onClick={() => view.style({ size: id })}
            >
              {letter}
            </button>
          ))}
        </span>
      )}
      <Divider />
      <Tooltip content="Bold" keys={["⌘", "B"]} side="top">
        <IconButton
          label="Bold"
          aria-pressed={style.bold}
          onClick={() => view.style({ bold: !style.bold })}
        >
          <Icon icon={Bold} />
        </IconButton>
      </Tooltip>
      <Menu {...p.menu("text-align")}>
        <Tooltip content="Align Text" side="top">
          <MenuTrigger
            render={
              <IconButton label={`Align Text: ${align?.[1] ?? "Left"}`}>
                <Icon icon={align?.[2] ?? TextAlignStart} />
              </IconButton>
            }
          />
        </Tooltip>
        <MenuContent
          side="top"
          align="center"
          sideOffset={14}
          label="Align Text"
          finalFocus={p.back}
        >
          {TEXT_ALIGN_ROWS.map(([id, label, icon]) => (
            <MenuItem
              key={id}
              checked={style.align === id}
              icon={<Icon icon={icon} />}
              onClick={() => view.style({ align: id })}
            >
              {label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      <Tooltip content="Color" side="top">
        <IconButton label="Color">
          <span
            className="sq-board-dot"
            style={{
              background:
                style.color ??
                (style.muted ? "var(--sq-text-secondary)" : "var(--sq-text-primary)"),
            }}
          />
        </IconButton>
      </Tooltip>
    </>
  );
}
