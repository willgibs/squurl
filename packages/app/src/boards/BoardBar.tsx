// The one bar at the foot of an open board. With nothing chosen it holds the tools; with something
// chosen, what can be done with it; while words are typed or chosen, how they look. It is the same
// piece of glass throughout: what it holds changes, its ends move apart or together, and Remove is
// always at its right end.
import type { BoardItem, BoardLayout, HexColor, ItemID, NodeID } from "@squurl/api/types";
import type { BoardDoc, BoardView, Tool } from "@squurl/canvas";
import type { ItemRecords } from "@squurl/data";
import {
  Button,
  Divider,
  Icon,
  IconButton,
  MenuItem,
  MenuSeparator,
  Popover,
  PopoverTrigger,
  ToolbarActions,
  Tooltip,
} from "@squurl/ui";
import {
  AlignStartVertical,
  Captions,
  Crop,
  Frame,
  Image as ImageIcon,
  Layers2,
  LayoutTemplate,
  Maximize2,
  Palette,
  RotateCcw,
  Scissors,
  SquareMinus,
  Type,
  X,
} from "lucide-react";
import { type ReactElement, useCallback, useRef, useState, useSyncExternalStore } from "react";
import { BarMenu, type BarState, Part, Worded } from "./BarParts.tsx";
import { BarWords } from "./BarWords.tsx";
import type { BoardAct } from "./BoardControls.tsx";
import { type BarFace, faceOf } from "./bar.ts";
import { ColorChoice } from "./ColorChoice.tsx";
import { type Chosen, chosenOn } from "./chosen.ts";
import { ALIGN_ROWS, ORDER_ROWS, SPACE_ROWS, TIDY_ROWS, TOOL_ROWS } from "./rows.ts";
import { TakePanel } from "./TakePanel.tsx";
import { GhostsContext, useBarWidth } from "./useMorph.ts";

/** The order the words go in for a bar that is too wide, each to its icon or to less. */
const FOLDS: Record<BarFace, readonly string[]> = {
  tools: [],
  chosen: ["remove", "second", "first", "take", "lift", "count"],
  words: ["remove", "face", "sizes"],
  crop: [],
  lift: [],
};
const LABELS: Record<BarFace, string> = {
  tools: "Tools",
  chosen: "Selection",
  words: "Text",
  crop: "Crop",
  lift: "Lift",
};

export interface BoardBarProps {
  view: BoardView;
  records: ItemRecords;
  act: BoardAct;
  /** Whether a thing can be lifted out of an item's picture here. */
  canLift(item: BoardItem): boolean;
  onTidy(layout: BoardLayout): void;
  /** Which menu over the board is open, the bar's among them. */
  open: string | null;
  onOpen(menu: string | null): void;
}

export function BoardBar(p: BoardBarProps): ReactElement {
  const { view, records } = p;
  const { engine } = view;
  const state = useSyncExternalStore(view.subscribe, () => view.state);
  const heard = useCallback((fn: () => void) => engine.subscribe(fn), [engine]);
  const doc = useSyncExternalStore(heard, () => engine.doc);
  const selection = useSyncExternalStore(heard, () => engine.selection);
  const now = {
    face: faceOf(state, doc, selection),
    chosen: chosenOn(doc, selection, p.canLift),
    first: [...selection][0],
    look: state,
  };
  // While a hand is on the board the bar holds still: a box drawn around ever more things would
  // have it change with each of them.
  const last = useRef(now);
  if (!state.busy) last.current = now;
  const { face, chosen, first, look } = last.current;

  const room = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  const ghosts = useRef<HTMLDivElement>(null);
  const middle = middleOf(chosen);
  const said =
    face === "words"
      ? [look.words.face, look.words.size, look.mixed.join()]
      : [middle, chosen.count, chosen.tidies, chosen.aligns, chosen.opens, chosen.lifts];
  const folds = useBarWidth(room, inside, ghosts, `${face} ${said.join(" ")}`, FOLDS[face].length);
  const bar: BarState = {
    view,
    menu: (name) => ({
      open: p.open === name,
      onOpenChange: (on) => p.onOpen(on ? name : null),
    }),
    folded: (word) => {
      const at = FOLDS[face].indexOf(word);
      return at !== -1 && at < folds;
    },
  };
  // A press on the bar leaves the keys with the board, or with the words that are being typed.
  const act: BoardAct = (what) => {
    p.act(what);
    if (what !== "open") view.keysAt.focus({ preventScroll: true });
  };

  return (
    <div ref={room} className="sq-board-bar">
      <ToolbarActions label={LABELS[face]} className="sq-board-bar-actions">
        <GhostsContext value={ghosts}>
          <div ref={inside} className="sq-board-bar-inside" data-face={face}>
            {face === "tools" ? (
              <Part key="tools">
                <Tools view={view} tool={state.tool} doc={doc} records={records} />
              </Part>
            ) : face === "crop" ? (
              <Part key="crop">
                <Button variant="quiet" disabled={!state.cropped} onClick={() => view.uncrop()}>
                  Whole Picture
                </Button>
                <Divider />
                <Button variant="quiet" onClick={() => view.finish()}>
                  Done
                </Button>
              </Part>
            ) : face === "lift" ? (
              <Part key="lift">
                <span className="sq-board-count sq-board-lift-says">
                  {state.lifting?.chosen
                    ? `${state.lifting.chosen} chosen`
                    : "Press the thing to lift"}
                </span>
                <Divider />
                <Button variant="quiet" onClick={() => view.liftChosen()}>
                  {state.lifting?.chosen ? "Lift" : "Lift All"}
                </Button>
                <Button variant="quiet" onClick={() => view.finish()}>
                  Cancel
                </Button>
              </Part>
            ) : face === "words" ? (
              <Part key="words" middle>
                <BarWords bar={bar} look={look} doc={doc} records={records} />
                {chosen.aligns ? <AlignMenu bar={bar} spaces={chosen.spaces} /> : null}
                <Divider />
              </Part>
            ) : (
              <>
                <Part key="count">
                  <span className="sq-board-count">
                    {chosen.count.toLocaleString("en-US")}
                    <span data-folded={bar.folded("count") || undefined}> selected</span>
                  </span>
                  <Tooltip content="Clear Selection" keys={["Esc"]} side="top">
                    <IconButton label="Clear Selection" size={28} onClick={() => engine.select([])}>
                      <Icon icon={X} size={14} />
                    </IconButton>
                  </Tooltip>
                  <Divider />
                </Part>
                <Part key={middle} middle>
                  <Middle
                    bar={bar}
                    chosen={chosen}
                    first={first}
                    doc={doc}
                    records={records}
                    act={act}
                    onTidy={p.onTidy}
                  />
                </Part>
              </>
            )}
            {face === "chosen" && chosen.opens ? (
              <Part key="open">
                <Tooltip content="Open" keys={["↵"]} side="top">
                  <IconButton label="Open" onClick={() => act("open")}>
                    <Icon icon={Maximize2} />
                  </IconButton>
                </Tooltip>
              </Part>
            ) : null}
            {face === "chosen" ? (
              <Part key="order">
                <BarMenu bar={bar} name="order" label="Order" icon={Layers2}>
                  {ORDER_ROWS.map(([step, label, keys]) => (
                    <MenuItem key={step} shortcut={keys} onClick={() => act(step)}>
                      {label}
                    </MenuItem>
                  ))}
                </BarMenu>
              </Part>
            ) : null}
            {face === "chosen" || face === "words" ? (
              <Part key="end">
                <Worded
                  folded={bar.folded("remove")}
                  label="Remove"
                  icon={SquareMinus}
                  keys={["⌫"]}
                  onClick={() => act("remove")}
                />
              </Part>
            ) : null}
          </div>
        </GhostsContext>
        <div ref={ghosts} className="sq-board-bar-ghosts" aria-hidden="true" inert />
      </ToolbarActions>
    </div>
  );
}

const TAKE_HINT = "Say what this one is for";

/** Which actions stand in the middle: another answer, other buttons there. */
const middleOf = (c: Chosen): string =>
  c.trashed > 0 ? "trashed" : c.crops ? "picture" : c.takes ? "page" : (c.only ?? "several");

function Tools(p: {
  view: BoardView;
  tool: Tool;
  doc: BoardDoc;
  records: ItemRecords;
}): ReactElement {
  const { view, tool } = p;
  // The colors stand open for as long as the tool is in hand, unless a press beside them has put
  // them away: that press may be the one that puts the color down.
  const [away, setAway] = useState(false);
  if (away && tool !== "color") setAway(false);
  return (
    <>
      {TOOL_ROWS.map(([id, label, key, icon]) => {
        const button = (
          <button
            type="button"
            className="sq-unbutton sq-board-tool"
            aria-label={label}
            aria-pressed={tool === id}
            aria-keyshortcuts={key}
            {...(id === "color" ? {} : { onClick: () => view.setTool(id) })}
          >
            <Icon icon={icon} />
          </button>
        );
        if (id !== "color")
          return (
            <Tooltip key={id} content={label} keys={[key]} side="top">
              {button}
            </Tooltip>
          );
        return (
          <Popover
            key={id}
            open={tool === id && !away}
            onOpenChange={(on, { reason }) => {
              if (on) view.setTool("color");
              else if (reason === "escape-key" || reason === "trigger-press")
                view.setTool("select");
              else setAway(true);
            }}
          >
            <Tooltip content={label} keys={[key]} side="top">
              <PopoverTrigger render={button} />
            </Tooltip>
            <ColorChoice
              doc={p.doc}
              records={p.records}
              value={view.state.color}
              onPick={(color) => view.putColor(color)}
              finalFocus={() => view.keysAt}
            />
          </Popover>
        );
      })}
    </>
  );
}

function Middle(p: {
  bar: BarState;
  chosen: Chosen;
  first: NodeID | undefined;
  doc: BoardDoc;
  records: ItemRecords;
  act: BoardAct;
  onTidy(layout: BoardLayout): void;
}): ReactElement | null {
  const { bar, chosen: c, act, doc, records } = p;
  const { view } = bar;
  const [first, second] = [bar.folded("first"), bar.folded("second")];
  const node = p.first && doc.get(p.first);
  if (c.trashed > 0)
    return (
      <>
        <Worded folded={first} label="Restore" icon={RotateCcw} onClick={() => act("restore")} />
        <Divider />
      </>
    );
  if (c.takes && node?.item?.itemId)
    return (
      <>
        {c.crops ? (
          <Worded
            folded={first}
            label="Crop"
            icon={Crop}
            keys={["⇧", "↵"]}
            onClick={() => act("crop")}
          />
        ) : null}
        {c.lifts ? (
          <Worded
            folded={bar.folded("lift")}
            label={c.lifts === "back" ? "Put Back" : "Lift"}
            icon={c.lifts === "back" ? ImageIcon : Scissors}
            keys={["X"]}
            onClick={() => act("lift")}
          />
        ) : null}
        <Popover {...bar.menu("take")}>
          <Tooltip content={TAKE_HINT} keys={["W"]} side="top">
            <PopoverTrigger
              render={
                bar.folded("take") ? (
                  <IconButton label="Take…" aria-keyshortcuts="W">
                    <Icon icon={Captions} />
                  </IconButton>
                ) : (
                  <Button variant="quiet" icon={<Icon icon={Captions} />} aria-keyshortcuts="W">
                    Take…
                  </Button>
                )
              }
            />
          </Tooltip>
          <TakePanel
            key={node.id}
            view={view}
            id={node.id}
            take={node.item.take}
            onClose={() => bar.menu("take").onOpenChange(false)}
          />
        </Popover>
        {c.crops ? (
          <TakeColors folded={second} records={records} item={node.item.itemId} act={act} />
        ) : null}
        <Divider />
      </>
    );
  if (c.only === "color" && node?.color)
    return (
      <>
        <Popover {...bar.menu("color")}>
          <PopoverTrigger
            render={
              <Button
                variant="quiet"
                icon={<span className="sq-board-dot" style={{ background: node.color.color }} />}
              >
                Color
              </Button>
            }
          />
          <ColorChoice
            doc={doc}
            records={records}
            value={node.color.color}
            onPick={(hex: HexColor) => view.setColor(hex)}
            finalFocus={() => view.keysAt}
          />
        </Popover>
        <Divider />
      </>
    );
  const tidy = c.tidies ? <TidyMenu bar={bar} folded={first} onTidy={p.onTidy} /> : null;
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
      {c.aligns ? <AlignMenu bar={bar} spaces={c.spaces} /> : null}
      {c.frames ? (
        <Worded folded={second} label="Frame" icon={Frame} onClick={() => act("frame")} />
      ) : null}
      {tidy || c.aligns || c.frames ? <Divider /> : null}
    </>
  );
}

/** A picture's own colors, put under it: once its colors have been read. */
function TakeColors(p: {
  folded: boolean;
  records: ItemRecords;
  item: ItemID;
  act: BoardAct;
}): ReactElement {
  const { records, item } = p;
  const has = useSyncExternalStore(
    useCallback((fn) => records.subscribe(fn), [records]),
    () => (records.get(item)?.palette?.length ?? 0) > 0,
  );
  return (
    <Worded
      folded={p.folded}
      label="Colors"
      icon={Palette}
      disabled={!has}
      onClick={() => p.act("colors")}
    />
  );
}

function TidyMenu(p: {
  bar: BarState;
  folded: boolean;
  onTidy(layout: BoardLayout): void;
}): ReactElement {
  return (
    <BarMenu
      bar={p.bar}
      name="tidy"
      label="Tidy Up"
      icon={LayoutTemplate}
      {...(p.folded
        ? {}
        : {
            button: (
              <Button variant="quiet" icon={<Icon icon={LayoutTemplate} />}>
                Tidy Up
              </Button>
            ),
          })}
    >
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
    </BarMenu>
  );
}

function AlignMenu({ bar, spaces }: { bar: BarState; spaces: boolean }): ReactElement {
  return (
    <BarMenu bar={bar} name="align" label="Align" icon={AlignStartVertical}>
      {ALIGN_ROWS.map(([edge, label, icon]) => (
        <MenuItem key={edge} icon={<Icon icon={icon} />} onClick={() => bar.view.align(edge)}>
          {label}
        </MenuItem>
      ))}
      {spaces ? <MenuSeparator /> : null}
      {spaces
        ? SPACE_ROWS.map(([axis, label, icon]) => (
            <MenuItem
              key={axis}
              icon={<Icon icon={icon} />}
              onClick={() => bar.view.distribute(axis)}
            >
              {label}
            </MenuItem>
          ))
        : null}
    </BarMenu>
  );
}
