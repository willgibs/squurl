// What the parts of the board's bar are made of.
import type { BoardView } from "@squurl/canvas";
import {
  Button,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Tooltip,
} from "@squurl/ui";
import { Check, type LucideIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { useFadeAway } from "./useMorph.ts";

/** A menu of the bar stands clear of its glass. */
const ABOVE = { side: "top", sideOffset: 14 } as const;

export interface BarState {
  view: BoardView;
  /** Which of the menus over the board is open. */
  menu(name: string): { open: boolean; onOpenChange(on: boolean): void };
  /** Whether a word of the bar has gone, for want of room. */
  folded(word: string): boolean;
}

/** A part of the bar that comes and goes as one. The middle one gives way while the glass moves. */
export function Part(p: { middle?: boolean; children: ReactNode }): ReactElement {
  const ref = useFadeAway();
  return (
    <div ref={ref} className="sq-board-bar-part" data-middle={p.middle || undefined}>
      {p.children}
    </div>
  );
}

/** A button with its word, or as its icon with the word as its name and in a tooltip. */
export function Worded(p: {
  folded: boolean;
  label: string;
  icon: LucideIcon;
  keys?: string[];
  disabled?: boolean;
  onClick(): void;
}): ReactElement {
  const { label, disabled = false, onClick } = p;
  const icon = <Icon icon={p.icon} />;
  if (!p.folded)
    return (
      <Button variant="quiet" icon={icon} disabled={disabled} onClick={onClick}>
        {label}
      </Button>
    );
  return (
    <Tooltip content={label} side="top" {...(p.keys ? { keys: p.keys } : {})}>
      <IconButton label={label} disabled={disabled} onClick={onClick}>
        {icon}
      </IconButton>
    </Tooltip>
  );
}

/** A button of the bar that opens a menu over it. */
export function BarMenu(p: {
  bar: BarState;
  name: string;
  /** The menu's name, and the button's unless `says` gives a longer one. */
  label: string;
  says?: string;
  /** What the button shows: its icon alone, or whatever `button` is. */
  icon?: LucideIcon;
  button?: ReactElement;
  align?: "start" | "center";
  children: ReactNode;
}): ReactElement {
  const { bar, label } = p;
  const trigger = (
    <MenuTrigger
      render={
        p.button ?? (
          <IconButton label={p.says ?? label}>{p.icon ? <Icon icon={p.icon} /> : null}</IconButton>
        )
      }
    />
  );
  return (
    <Menu {...bar.menu(p.name)}>
      <Tooltip content={label} side="top">
        {trigger}
      </Tooltip>
      <MenuContent
        {...ABOVE}
        align={p.align ?? "center"}
        label={label}
        data-board-keep=""
        finalFocus={() => bar.view.keysAt}
      >
        {p.children}
      </MenuContent>
    </Menu>
  );
}

/** One of several choices, ticked when it is the one. */
export function Choice(p: {
  on: boolean;
  lead?: ReactNode;
  onClick(): void;
  children: ReactNode;
}): ReactElement {
  return (
    <MenuItem
      checked={p.on}
      icon={
        <>
          <span className="sq-menu-check" aria-hidden="true">
            {p.on ? <Icon icon={Check} size={14} /> : null}
          </span>
          {p.lead}
        </>
      }
      onClick={p.onClick}
    >
      {p.children}
    </MenuItem>
  );
}
