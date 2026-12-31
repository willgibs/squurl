// The menu of a secondary click on an open board, or Shift F10: for what is chosen, or for the
// board itself. It has everything the bar at the foot has, so that none of it needs a pointer.
import type { BoardItem, BoardLayout } from "@squurl/api/types";
import { type BoardView, canPresent, FACES } from "@squurl/canvas";
import type { ItemRecords } from "@squurl/data";
import { Icon, Menu, MenuContent, MenuItem, MenuSeparator, MenuSubmenu } from "@squurl/ui";
import { type ReactElement, useSyncExternalStore } from "react";
import { keepsInSight } from "../inSight.ts";
import { Choice } from "./BarParts.tsx";
import type { BoardAct } from "./BoardControls.tsx";
import { chosenOn, sightsOn, tidyGroups } from "./chosen.ts";
import {
  ALIGN_ROWS,
  FACE_ROWS,
  ORDER_ROWS,
  SIZE_ROWS,
  SPACE_ROWS,
  TEXT_ALIGN_ROWS,
  TIDY_ROWS,
} from "./rows.ts";

export interface MenuPoint {
  x: number;
  y: number;
}

export function BoardMenu(p: {
  view: BoardView;
  records: ItemRecords;
  at: MenuPoint | null;
  onClose(): void;
  act: BoardAct;
  /** Whether a thing can be lifted out of an item's picture here. */
  canLift(item: BoardItem): boolean;
  onTidy(layout: BoardLayout): void;
  /** Opens one of the bar's own menus: the choice of a color. */
  onOpen(menu: string): void;
}): ReactElement {
  const { view, at, act } = p;
  const { engine } = view;
  const selection = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.selection,
  );
  return (
    <Menu open={at !== null} onOpenChange={(open) => !open && p.onClose()}>
      {at ? (
        <MenuContent
          anchor={{ getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) }}
          label={selection.size > 0 ? "Selection" : "Board"}
          data-board-keep=""
          // The board, or a title that is ready to type.
          finalFocus={() => view.keysAt}
        >
          {selection.size === 0 ? (
            <ForBoard view={view} act={act} onTidy={p.onTidy} />
          ) : (
            <ForChosen
              view={view}
              records={p.records}
              act={act}
              canLift={p.canLift}
              onTidy={p.onTidy}
              onOpen={p.onOpen}
            />
          )}
        </MenuContent>
      ) : null}
    </Menu>
  );
}

const Present = ({ act }: { act: BoardAct }): ReactElement => (
  <MenuItem shortcut="⌥⌘P" onClick={() => act("present")}>
    Present
  </MenuItem>
);

const TidyRows = ({ onTidy }: { onTidy(layout: BoardLayout): void }): ReactElement => (
  <MenuSubmenu label="Tidy Up">
    {TIDY_ROWS.map(([layout, label, keys, icon]) => (
      <MenuItem
        key={layout}
        icon={<Icon icon={icon} />}
        {...(keys ? { shortcut: keys } : {})}
        onClick={() => onTidy(layout)}
      >
        {label}
      </MenuItem>
    ))}
  </MenuSubmenu>
);

function ForBoard(p: {
  view: BoardView;
  act: BoardAct;
  onTidy(layout: BoardLayout): void;
}): ReactElement {
  const { doc } = p.view.engine;
  return (
    <>
      {canPresent(doc) ? (
        <>
          <Present act={p.act} />
          <MenuSeparator />
        </>
      ) : null}
      {tidyGroups(doc).length > 0 ? (
        <>
          <TidyRows onTidy={p.onTidy} />
          <MenuSeparator />
        </>
      ) : null}
      <MenuItem shortcut="⌘A" disabled={doc.nodes.size === 0} onClick={() => p.act("all")}>
        Select All
      </MenuItem>
      <MenuItem shortcut="⇧1" onClick={() => p.act("fit")}>
        Fit Board
      </MenuItem>
    </>
  );
}

function ForChosen(p: {
  view: BoardView;
  records: ItemRecords;
  act: BoardAct;
  canLift(item: BoardItem): boolean;
  onTidy(layout: BoardLayout): void;
  onOpen(menu: string): void;
}): ReactElement {
  const { view, act } = p;
  const { doc, selection } = view.engine;
  const c = chosenOn(doc, selection, p.canLift);
  const [first] = selection;
  const item = first && doc.get(first)?.item?.itemId;
  const colors = c.crops && item ? (p.records.get(item)?.palette?.length ?? 0) : 0;
  const open = c.opens ? (
    <MenuItem shortcut="↵" takesFocus onClick={() => act("open")}>
      Open
    </MenuItem>
  ) : null;
  const inSight =
    keepsInSight() && sightsOn(doc, selection).length > 0 ? (
      <MenuItem onClick={() => act("inSight")}>Keep in Sight</MenuItem>
    ) : null;
  const crop = c.crops ? (
    <MenuItem shortcut="⇧↵" onClick={() => act("crop")}>
      Crop
    </MenuItem>
  ) : null;
  const lift = c.lifts ? (
    <MenuItem shortcut="X" onClick={() => act("lift")}>
      {c.lifts === "back" ? "Put Back in Its Picture" : "Lift Out of Its Picture"}
    </MenuItem>
  ) : null;
  const own =
    open ||
    inSight ||
    crop ||
    c.takes ||
    colors ||
    c.trashed > 0 ||
    c.only === "frame" ||
    c.only === "color" ||
    c.words;
  const together = c.tidies || c.aligns || (c.frames && c.count > 1);
  return (
    <>
      {open}
      {inSight}
      {crop}
      {lift}
      {c.takes ? (
        <MenuItem shortcut="W" takesFocus onClick={() => p.onOpen("take")}>
          What to Take…
        </MenuItem>
      ) : null}
      {colors > 0 ? <MenuItem onClick={() => act("colors")}>Take Colors</MenuItem> : null}
      {c.trashed > 0 ? (
        <MenuItem onClick={() => act("restore")}>Restore from Trash</MenuItem>
      ) : null}
      {c.only === "frame" ? (
        <MenuItem shortcut="↵" onClick={() => act("rename")}>
          Rename
        </MenuItem>
      ) : null}
      {c.only === "frame" ? <Present act={act} /> : null}
      {c.only === "color" ? (
        <MenuItem takesFocus onClick={() => p.onOpen("color")}>
          Color…
        </MenuItem>
      ) : null}
      {c.words ? <WordRows view={view} onColor={() => p.onOpen("words-color")} /> : null}
      {own ? <MenuSeparator /> : null}
      {c.tidies ? <TidyRows onTidy={p.onTidy} /> : null}
      {c.aligns ? (
        <MenuSubmenu label="Align">
          {ALIGN_ROWS.map(([edge, label, icon]) => (
            <MenuItem key={edge} icon={<Icon icon={icon} />} onClick={() => view.align(edge)}>
              {label}
            </MenuItem>
          ))}
          {c.spaces ? <MenuSeparator /> : null}
          {c.spaces
            ? SPACE_ROWS.map(([axis, label, icon]) => (
                <MenuItem
                  key={axis}
                  icon={<Icon icon={icon} />}
                  onClick={() => view.distribute(axis)}
                >
                  {label}
                </MenuItem>
              ))
            : null}
        </MenuSubmenu>
      ) : null}
      {c.frames && c.count > 1 ? (
        <MenuItem onClick={() => act("frame")}>Put in a Frame</MenuItem>
      ) : null}
      {together ? <MenuSeparator /> : null}
      <MenuItem shortcut="⌘D" onClick={() => act("duplicate")}>
        Duplicate
      </MenuItem>
      <MenuSubmenu label="Order">
        {ORDER_ROWS.map(([step, label, keys]) => (
          <MenuItem key={step} shortcut={keys} onClick={() => act(step)}>
            {label}
          </MenuItem>
        ))}
      </MenuSubmenu>
      <MenuSeparator />
      <MenuItem shortcut="⌫" onClick={() => act("remove")}>
        Remove from Board
      </MenuItem>
    </>
  );
}

/** How chosen words look: the bar's choices again. */
function WordRows({ view, onColor }: { view: BoardView; onColor(): void }): ReactElement {
  const { words, mixed } = useSyncExternalStore(view.subscribe, () => view.state);
  const bold = words.bold && !mixed.includes("bold");
  return (
    <>
      <MenuSubmenu label="Font">
        {FACE_ROWS.map(([id, label]) => (
          <Choice
            key={id}
            on={words.face === id && !mixed.includes("face")}
            onClick={() => view.style({ face: id })}
          >
            <span style={{ fontFamily: FACES[id] }}>{label}</span>
          </Choice>
        ))}
      </MenuSubmenu>
      <MenuSubmenu label="Size">
        {SIZE_ROWS.map(([id, label]) => (
          <Choice
            key={id}
            on={words.size === id && !mixed.includes("size")}
            onClick={() => view.style({ size: id })}
          >
            {label}
          </Choice>
        ))}
      </MenuSubmenu>
      <MenuSubmenu label="Align Text">
        {TEXT_ALIGN_ROWS.map(([id, label]) => (
          <Choice
            key={id}
            on={words.align === id && !mixed.includes("align")}
            onClick={() => view.style({ align: id })}
          >
            {label}
          </Choice>
        ))}
      </MenuSubmenu>
      <MenuItem shortcut="⌘B" checkbox checked={bold} onClick={() => view.style({ bold: !bold })}>
        Bold
      </MenuItem>
      <MenuItem takesFocus onClick={onColor}>
        Color…
      </MenuItem>
    </>
  );
}
