import { ChevronRight } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useRef,
} from "react";
import { Glass } from "../components/Glass.tsx";
import { cx, Icon } from "../components/util.tsx";
import { along, useOneStop } from "../oneStop.ts";

const UP_AND_DOWN = along("ArrowUp", "ArrowDown");
/** A row whose name is being written is no stop: its field is one, and has the arrows to itself. */
const ROWS = ".sq-rail-row:not([data-naming]), .sq-rail-door";

/**
 * The slim sidebar rail (recipes §3): a glass panel 8 px from the window edge. Its rows are one stop
 * of Tab together, with the headings that lead somewhere: up and down go from one to the next.
 */
export function SidebarRail({
  children,
  label = "Sidebar",
  className,
  style,
}: {
  children: ReactNode;
  label?: string;
  className?: string;
  style?: CSSProperties | undefined;
}): ReactElement {
  const box = useRef<HTMLElement>(null);
  useOneStop(box, ROWS, UP_AND_DOWN);
  return (
    <Glass
      ref={box}
      as="aside"
      material="rail"
      shape="window"
      aria-label={label}
      className={cx("sq-rail", className)}
      style={style}
    >
      {children}
    </Glass>
  );
}

/** The top row: room for the window controls and the hide-sidebar button. */
export function RailHeader({ children }: { children: ReactNode }): ReactElement {
  return <div className="sq-rail-header">{children}</div>;
}

export function RailNav({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <nav aria-label={label} className="sq-rail-nav">
      {children}
    </nav>
  );
}

/** Where a section's heading leads: the page of everything in it. */
export interface RailDoor {
  href: string;
  /** That page shows. */
  current: boolean;
  onOpen(): void;
}

/**
 * A section label (11 px, the floor), with an optional trailing button such as New collection. With
 * a `door` it is a link to the section's own page, which it shows under the pointer alone.
 */
export function RailSection({
  title,
  action,
  door,
}: {
  title: string;
  action?: ReactNode;
  door?: RailDoor;
}): ReactElement {
  return (
    <div className="sq-rail-section">
      {door ? (
        <a
          className="sq-rail-door"
          href={door.href}
          aria-label={`Go to ${title}`}
          aria-current={door.current ? "page" : undefined}
          onClick={(e: MouseEvent) => {
            e.preventDefault();
            door.onOpen();
          }}
        >
          {title}
          <Icon icon={ChevronRight} size={12} />
        </a>
      ) : (
        <span>{title}</span>
      )}
      {action}
    </div>
  );
}

/** What a row's menu stands beside: the row, or the pointer's place. */
export type RailMenuAnchor = Element | { getBoundingClientRect(): DOMRect };

export interface RailLinkProps {
  href: string;
  children: ReactNode;
  /** An `<Icon>` or a collection's `<PictureMark>`. */
  icon?: ReactNode;
  /** Only Inbox shows a count at rest. */
  count?: number;
  current?: boolean;
  /** 1 for a collection inside another: the row starts one step in from its parent's. */
  depth?: number;
  onNavigate?: () => void;
  /**
   * Opens the row's menu: a secondary click, where the pointer is, or Control Return, Shift F10 and
   * the context menu key, beside the row.
   */
  onMenu?: ((anchor: RailMenuAnchor) => void) | undefined;
  /** Its menu is open. */
  menuOpen?: boolean;
  /** What is dropped on the row is refused: it does not light up. */
  refuses?: boolean;
  "data-preview"?: string | undefined;
  /** Marks the row as a place saves can be dropped on (what a drop means is the app's). */
  "data-drop"?: string | undefined;
}

/** A row while its name is written: the field where the name was. */
export function RailNaming({
  icon,
  depth = 0,
  children,
}: {
  icon: ReactNode;
  depth?: number;
  children: ReactNode;
}): ReactElement {
  return (
    <div className="sq-rail-row" data-naming="" data-depth={depth > 0 ? depth : undefined}>
      {icon}
      {children}
    </div>
  );
}

/** A row: a real link. The current row is neutral, never Ember. */
export function RailLink({
  href,
  children,
  icon,
  count,
  current = false,
  depth = 0,
  onNavigate,
  onMenu,
  menuOpen = false,
  refuses = false,
  "data-preview": preview,
  "data-drop": drop,
}: RailLinkProps): ReactElement {
  return (
    <a
      href={href}
      className="sq-rail-row"
      // The label and count are adjacent spans, which a computed name runs together
      // ("Inbox12"), so a text label with a count gets an explicit name.
      aria-label={
        count !== undefined && typeof children === "string"
          ? `${children}, ${count.toLocaleString("en-US")}`
          : undefined
      }
      aria-current={current ? "page" : undefined}
      data-depth={depth > 0 ? depth : undefined}
      data-preview={preview}
      data-drop={drop}
      data-menu-open={menuOpen ? "" : undefined}
      data-refuses={refuses ? "" : undefined}
      onContextMenu={
        onMenu
          ? (e: MouseEvent) => {
              e.preventDefault();
              const { clientX: x, clientY: y } = e;
              onMenu({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
            }
          : undefined
      }
      onKeyDown={
        onMenu
          ? (e: KeyboardEvent<HTMLElement>) => {
              const opens =
                e.key === "ContextMenu" ||
                (e.key === "F10" && e.shiftKey) ||
                (e.key === "Enter" && e.ctrlKey);
              if (!opens) return;
              e.preventDefault();
              onMenu(e.currentTarget);
            }
          : undefined
      }
      onClick={
        onNavigate
          ? (e: MouseEvent) => {
              e.preventDefault();
              onNavigate();
            }
          : undefined
      }
    >
      {icon}
      <span className="sq-rail-label">{children}</span>
      {count === undefined ? null : (
        <span className="sq-rail-count">{count.toLocaleString("en-US")}</span>
      )}
    </a>
  );
}

/**
 * A row that acts on the spot rather than going somewhere: a real button, drawn as the links are.
 * `trail` stands where a count would.
 */
export function RailButton({
  icon,
  children,
  trail,
  depth = 0,
  offered = false,
  ...rest
}: {
  icon?: ReactNode;
  children: ReactNode;
  trail?: ReactNode;
  depth?: number;
  /** The row Return would take. */
  offered?: boolean;
  "data-drop"?: string | undefined;
} & ButtonHTMLAttributes<HTMLButtonElement>): ReactElement {
  return (
    <button
      type="button"
      {...rest}
      className="sq-unbutton sq-rail-row"
      data-depth={depth > 0 ? depth : undefined}
      data-offered={offered ? "" : undefined}
    >
      {icon}
      <span className="sq-rail-label">{children}</span>
      {trail ? <span className="sq-rail-trail">{trail}</span> : null}
    </button>
  );
}
