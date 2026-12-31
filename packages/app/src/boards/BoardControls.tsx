// What floats over an open board: its name at the left, the zoom at the right, and the bar for what
// is chosen, in the focused view's glass. All of it leaves once nothing has been touched for two
// seconds and nothing is chosen, so a board shown to someone is only the board.
import type { Board, BoardLayout, ItemID } from "@squurl/api/types";
import { type BoardView, canPresent, type OrderStep } from "@squurl/canvas";
import type { CoreClient } from "@squurl/core-client";
import type { ItemRecords } from "@squurl/data";
import {
  Button,
  Glass,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Popover,
  PopoverTrigger,
  Tooltip,
} from "@squurl/ui";
import { ChevronDown, ChevronLeft, Minus, Play, Plus, Share } from "lucide-react";
import { type ReactElement, useRef, useState, useSyncExternalStore } from "react";
import { NameField } from "../collections/NameField.tsx";
import { displayName, fullName } from "../collections/names.ts";
import type { BoardMovieOut, BoardPDFOut, BoardPictureOut } from "../host.ts";
import type { Toast } from "../shell/useUndoLog.ts";
import { BoardBar } from "./BoardBar.tsx";
import { BoardPicturePopover, type PictureChoice } from "./BoardPicturePanel.tsx";
import type { BoardDrawing } from "./draw.tsx";
import { useBoardFile } from "./useBoardFile.ts";
import { useStillness } from "./useStillness.ts";

/** 8 px under the glass, whose edge is 4 px below the buttons in it. */
const BELOW = 12;

export type BoardAct = (
  what:
    | OrderStep
    | "open"
    | "inSight"
    | "crop"
    | "lift"
    | "colors"
    | "rename"
    | "frame"
    | "restore"
    | "remove"
    | "duplicate"
    | "all"
    | "fit"
    | "present",
) => void;

export interface BoardControlsProps {
  view: BoardView;
  board: Board;
  /** The board was just made: its name is ready to type. */
  naming: boolean;
  /** The menu for what is chosen is open. */
  menuOpen: boolean;
  onBack(): void;
  onRename(name: string): void;
  /** The name's field has closed. */
  onNamed(): void;
  onTrash(): void;
  act: BoardAct;
  /** Lays out what is chosen, or everything. */
  onTidy(layout: BoardLayout): void;
  records: ItemRecords;
  /** Which menu over the board is open. */
  open: string | null;
  onOpen(menu: string | null): void;
  /** The library is open beside the board. */
  library: boolean;
  onLibrary(): void;
  /** Who is at work, if an app is. */
  agents: ReactElement | null;
  /** How a picture of the board leaves the app; absent where it cannot. */
  picture?: BoardPictureOut | undefined;
  /** And a PDF of it, and a movie. */
  pdf?: BoardPDFOut | undefined;
  movie?: BoardMovieOut | undefined;
  client: CoreClient;
  drawing: BoardDrawing;
  isMissing(id: ItemID): boolean;
  toast: Toast;
}

export function BoardControls(p: BoardControlsProps): ReactElement {
  const { view } = p;
  const { engine } = view;
  const box = useRef<HTMLDivElement>(null);
  const state = useSyncExternalStore(view.subscribe, () => view.state);
  const selection = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.selection,
  );
  const [renaming, setRenaming] = useState(p.naming);
  const [choice, setChoice] = useState<PictureChoice | null>(null);
  // Not the panel's: one that is being saved goes on when the panel closes, and is there to be
  // stopped when it is opened again.
  const pdf = useBoardFile(p.pdf, engine, p.toast, "PDF");
  const movie = useBoardFile(p.movie, engine, p.toast, "movie");
  const menu = (which: "name" | "zoom" | "picture") => ({
    open: p.open === which,
    onOpenChange: (on: boolean) => p.onOpen(on ? which : null),
  });
  const working =
    selection.size > 0 ||
    renaming ||
    p.open !== null ||
    p.menuOpen ||
    state.busy ||
    state.tool !== "select" ||
    state.editing !== null;
  const still = useStillness(box, working);
  // A press on a control leaves the keys with the board.
  const back = () => view.root.focus({ preventScroll: true });
  const then = (act: () => void) => () => {
    act();
    back();
  };
  const toBoard = () => view.root;

  return (
    // The board is told that these belong to it: a press on one does not end what is being cropped.
    <div
      ref={box}
      className="sq-board-controls"
      data-idle={still || undefined}
      data-picture={p.picture ? "" : undefined}
      data-board-keep=""
    >
      <Glass className="sq-board-capsule sq-board-name" role="group" aria-label="Board">
        <Tooltip content="Back" keys={["Esc"]}>
          <IconButton label="Back" tone="on-glass" onClick={p.onBack}>
            <Icon icon={ChevronLeft} />
          </IconButton>
        </Tooltip>
        {renaming ? (
          <NameField
            initial={fullName(p.board)}
            label="Board name"
            onDone={(name) => {
              setRenaming(false);
              if (name !== null) p.onRename(name);
              p.onNamed();
            }}
          />
        ) : (
          <Menu {...menu("name")}>
            <MenuTrigger
              render={
                <button type="button" className="sq-unbutton sq-board-name-button">
                  <span className="sq-board-name-words">{fullName(p.board)}</span>
                  <Icon icon={ChevronDown} size={14} />
                </button>
              }
            />
            <MenuContent
              align="start"
              sideOffset={BELOW}
              label={`Actions for ${displayName(p.board)}`}
              finalFocus={toBoard}
            >
              <MenuItem takesFocus onClick={() => setRenaming(true)}>
                Rename
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={p.onTrash}>Move to Trash</MenuItem>
            </MenuContent>
          </Menu>
        )}
      </Glass>

      <Glass className="sq-board-capsule sq-board-zoom" role="group" aria-label="Zoom">
        <Tooltip content="Zoom Out" keys={["⌘", "−"]}>
          <IconButton label="Zoom Out" tone="on-glass" onClick={then(() => view.zoomStep(-1))}>
            <Icon icon={Minus} />
          </IconButton>
        </Tooltip>
        <Menu {...menu("zoom")}>
          <MenuTrigger
            render={
              <button type="button" className="sq-unbutton sq-board-percent" aria-label="Zoom">
                {`${Math.round(state.zoom * 100)}%`}
              </button>
            }
          />
          <MenuContent align="center" sideOffset={BELOW} label="Zoom" finalFocus={toBoard}>
            <MenuItem shortcut="⇧1" onClick={() => view.fit()}>
              Fit Board
            </MenuItem>
            <MenuItem
              shortcut="⇧2"
              disabled={selection.size === 0}
              onClick={() => view.fitSelection()}
            >
              Fit Selection
            </MenuItem>
            <MenuItem shortcut="⌘0" onClick={() => view.zoom(1)}>
              100%
            </MenuItem>
          </MenuContent>
        </Menu>
        <Tooltip content="Zoom In" keys={["⌘", "+"]}>
          <IconButton label="Zoom In" tone="on-glass" onClick={then(() => view.zoomStep(1))}>
            <Icon icon={Plus} />
          </IconButton>
        </Tooltip>
      </Glass>
      {p.agents}
      {p.library ? null : (
        <Glass className="sq-board-capsule sq-board-add" role="group" aria-label="Add and Export">
          <Tooltip content="Present" keys={["⌥", "⌘", "P"]}>
            <IconButton
              label="Present"
              tone="on-glass"
              disabled={!canPresent(engine.doc)}
              onClick={() => p.act("present")}
            >
              <Icon icon={Play} />
            </IconButton>
          </Tooltip>
          {p.picture ? (
            <Popover {...menu("picture")}>
              <Tooltip content="Export">
                <PopoverTrigger
                  render={
                    <IconButton
                      label="Export"
                      tone="on-glass"
                      disabled={engine.doc.nodes.size === 0}
                    >
                      <Icon icon={Share} />
                    </IconButton>
                  }
                />
              </Tooltip>
              <BoardPicturePopover
                view={view}
                board={p.board}
                drawing={p.drawing}
                isMissing={p.isMissing}
                out={p.picture}
                pdf={pdf}
                movie={movie}
                client={p.client}
                choice={choice ?? firstChoice(view)}
                onChoice={setChoice}
                onClose={() => p.onOpen(null)}
                toast={p.toast}
                anchor={() => box.current?.querySelector(".sq-board-add") ?? null}
                finalFocus={toBoard}
              />
            </Popover>
          ) : null}
          <span className="sq-divider-v" aria-hidden="true" />
          <Tooltip content="Add From Library" keys={["⌘", "F"]}>
            <Button variant="ink" icon={<Icon icon={Plus} />} onClick={p.onLibrary}>
              Add
            </Button>
          </Tooltip>
        </Glass>
      )}

      <BoardBar
        view={view}
        records={p.records}
        act={p.act}
        canLift={p.drawing.canLift}
        onTidy={p.onTidy}
        open={p.open}
        onOpen={p.onOpen}
      />
    </div>
  );
}

/** The frame that is chosen, if one is, else the whole board; twice its size, on what is seen now. */
function firstChoice({ engine }: BoardView): PictureChoice {
  const [id, ...more] = engine.selection;
  const frame = id !== undefined && more.length === 0 ? engine.doc.nodes.get(id)?.frame : undefined;
  const dark = getComputedStyle(document.documentElement).colorScheme === "dark";
  return {
    frameId: frame && id ? id : null,
    size: 2,
    as: "picture",
    background: dark ? "dark" : "light",
    shape: "wide",
    pace: "calm",
  };
}
