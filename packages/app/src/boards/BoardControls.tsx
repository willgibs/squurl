// What floats over an open board: its name at the left, the zoom at the right, and the bar for what
// is chosen, in the focused view's glass. All of it leaves once nothing has been touched for two
// seconds and nothing is chosen, so a board shown to someone is only the board.
import type { Board } from "@squurl/api/types";
import type { BoardView, OrderStep } from "@squurl/canvas";
import {
  Button,
  Divider,
  Glass,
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
  ChevronDown,
  ChevronLeft,
  Crop,
  Layers2,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  SquareMinus,
  X,
} from "lucide-react";
import { type ReactElement, useRef, useState, useSyncExternalStore } from "react";
import { NameField } from "../collections/NameField.tsx";
import { displayName, fullName } from "../collections/names.ts";
import { ORDER_ROWS } from "./BoardMenu.tsx";
import { chosenOn } from "./chosen.ts";
import { useStillness } from "./useStillness.ts";

export type BoardAct = (
  what: OrderStep | "open" | "crop" | "restore" | "remove" | "duplicate" | "all" | "fit",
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
  /** The library is open beside the board. */
  library: boolean;
  onLibrary(): void;
  /** Who is at work, if an app is. */
  agents: ReactElement | null;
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
  const [open, setOpen] = useState<"name" | "zoom" | "order" | null>(null);
  const menu = (which: "name" | "zoom" | "order") => ({
    open: open === which,
    onOpenChange: (on: boolean) => setOpen(on ? which : null),
  });
  const working = selection.size > 0 || renaming || open !== null || p.menuOpen || state.busy;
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
    <div ref={box} className="sq-board-controls" data-idle={still || undefined} data-board-keep="">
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
              label={`Actions for ${displayName(p.board)}`}
              finalFocus={toBoard}
            >
              {/* Once the menu has let go of the focus, or it would take it from the field. */}
              <MenuItem onClick={() => setTimeout(() => setRenaming(true))}>Rename</MenuItem>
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
          <MenuContent align="center" label="Zoom" finalFocus={toBoard}>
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
        <Glass className="sq-board-capsule sq-board-add" role="group" aria-label="Add">
          <Tooltip content="Add From Library" keys={["⌘", "F"]}>
            <Button variant="ink" icon={<Icon icon={Plus} />} onClick={p.onLibrary}>
              Add
            </Button>
          </Tooltip>
        </Glass>
      )}

      <ChosenBar
        view={view}
        cropping={state.cropping !== null}
        cropped={state.cropped}
        act={(what) => {
          p.act(what);
          if (what !== "open") back();
        }}
        order={menu("order")}
      />
    </div>
  );
}

/** The bar at the foot for what is chosen, with the selection bar's rise and fall. */
function ChosenBar(p: {
  view: BoardView;
  cropping: boolean;
  /** Part of the picture being cropped is cut away. */
  cropped: boolean;
  act: BoardAct;
  order: { open: boolean; onOpenChange(on: boolean): void };
}): ReactElement {
  const { view, act } = p;
  const { engine } = view;
  const doc = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.doc,
  );
  const selection = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.selection,
  );
  const now = chosenOn(doc, selection);
  const open = now.count > 0 || p.cropping;
  // What it said stays while the bar drops away.
  const last = useRef(now);
  if (now.count > 0) last.current = now;
  const c = last.current;
  return (
    <div className="sq-board-bar" data-open={open ? "" : undefined} inert={!open}>
      <ToolbarActions label={p.cropping ? "Crop" : "Selection"} className="sq-board-bar-actions">
        {p.cropping ? (
          <>
            <Button variant="quiet" disabled={!p.cropped} onClick={() => view.uncrop()}>
              Whole Picture
            </Button>
            <Divider />
            <Button variant="quiet" onClick={() => view.finish()}>
              Done
            </Button>
          </>
        ) : (
          <>
            <span className="sq-board-count">
              {c.count.toLocaleString()}
              <span> selected</span>
            </span>
            <Tooltip content="Clear Selection" keys={["Esc"]}>
              <IconButton label="Clear Selection" size={28} onClick={() => engine.select([])}>
                <Icon icon={X} size={14} />
              </IconButton>
            </Tooltip>
            <Divider />
            {c.trashed > 0 ? (
              <Button
                variant="quiet"
                icon={<Icon icon={RotateCcw} />}
                onClick={() => act("restore")}
              >
                Restore
              </Button>
            ) : c.crops ? (
              <Button variant="quiet" icon={<Icon icon={Crop} />} onClick={() => act("crop")}>
                Crop
              </Button>
            ) : null}
            <Menu {...p.order}>
              <Tooltip content="Order">
                <MenuTrigger
                  render={
                    <IconButton label="Order">
                      <Icon icon={Layers2} />
                    </IconButton>
                  }
                />
              </Tooltip>
              <MenuContent side="top" align="center" label="Order" finalFocus={() => view.root}>
                {ORDER_ROWS.map(([step, label, keys]) => (
                  <MenuItem key={step} shortcut={keys} onClick={() => act(step)}>
                    {label}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
            {c.opens ? (
              <Tooltip content="Open" keys={["↵"]}>
                <IconButton label="Open" onClick={() => act("open")}>
                  <Icon icon={Maximize2} />
                </IconButton>
              </Tooltip>
            ) : null}
            <Button
              variant="quiet"
              icon={<Icon icon={SquareMinus} />}
              onClick={() => act("remove")}
            >
              Remove
            </Button>
          </>
        )}
      </ToolbarActions>
    </div>
  );
}
