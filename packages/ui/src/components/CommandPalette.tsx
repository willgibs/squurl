import { Check, Search, X } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Kbd } from "./Kbd.tsx";
import { cx, Icon } from "./util.tsx";

/** One row. Text is shown as text only; untrusted names must be cleaned before they get here. */
export interface PaletteOption {
  /** Unique within the palette. */
  id: string;
  title: string;
  /** The quiet second line (saves, collections, tags). */
  subtitle?: string;
  /** What kind of thing it is, at the end of its row until the row is chosen. */
  detail?: string;
  /** The 36 px thumbnail or icon tile at the start of the row. */
  leading?: ReactNode;
  /** Key caps at the end of the row (commands), e.g. ["⌘", "1"]. */
  shortcut?: readonly string[];
  /** A row that turns something on and off: whether it is on (the menus' check at its end). */
  checked?: boolean;
  /** Shown with ↵ at the end of the row while it is the active row, e.g. "Open". */
  hint?: string;
  /** A 40 px row (commands) instead of 48 px. */
  compact?: boolean;
  /** Its title is not an answer to the typed text: no part of it is drawn bold. */
  plain?: boolean;
}

export interface PaletteGroup {
  id: string;
  label: string;
  options: readonly PaletteOption[];
  /** Empties a list the app keeps, from a quiet button at the end of the label's line. */
  clear?: { label: string; onClear(): void };
}

export interface CommandPaletteProps {
  open: boolean;
  value: string;
  onValueChange(value: string): void;
  groups: readonly PaletteGroup[];
  /** The text the groups answer: its first match in each title is drawn bold. */
  match?: string;
  onChoose(option: PaletteOption): void;
  /** Escape, the scrim, or the palette asked to close. */
  onClose(): void;
  /** Shown in the list when there are no groups (no results), or null for nothing. */
  emptyText?: string | null;
  label?: string;
  inputLabel?: string;
  placeholder?: string;
  /** The key hints along the bottom. */
  footer?: ReactNode;
  className?: string;
  inputRef?: Ref<HTMLInputElement>;
  /**
   * The groups do not yet answer `value` (results are on their way). Return pressed meanwhile
   * chooses from the answer when it arrives, never from the list it replaces.
   */
  pending?: boolean;
  /**
   * The groups answer `value` as far as they are known, and more is on its way. A Return pressed
   * while there was nothing to choose from goes on waiting for the whole answer; one pressed on
   * what shows chooses from that.
   */
  partial?: boolean;
  /**
   * Closing could not give focus back (what had it is gone or hidden): move it somewhere useful.
   * Without this, focus is left on the page body.
   */
  onFocusLost?: () => void;
  /** Stories: the row drawn active before any key is pressed. */
  defaultActive?: string;
  /** Drawn in the field before the text: a search's chips. */
  chips?: ReactNode;
  /**
   * A key in the field (its `target`), before the palette's own: preventing its default keeps it
   * from them.
   */
  onInputKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
}

/** The first case-insensitive match of `needle` in `text`, as [before, match, after]. */
export function splitMatch(text: string, needle: string): [string, string, string] | null {
  const n = needle.trim();
  if (!n) return null;
  const lower = text.toLocaleLowerCase();
  // Lower-casing can change a string's length; then offsets would not line up, so skip it.
  if (lower.length !== text.length) return null;
  const at = lower.indexOf(n.toLocaleLowerCase());
  if (at < 0) return null;
  return [text.slice(0, at), text.slice(at, at + n.length), text.slice(at + n.length)];
}

function Title({ text, match }: { text: string; match: string | undefined }): ReactElement {
  const parts = match ? splitMatch(text, match) : null;
  if (!parts) return <span className="sq-palette-title">{text}</span>;
  return (
    <span className="sq-palette-title">
      {parts[0]}
      <strong>{parts[1]}</strong>
      {parts[2]}
    </span>
  );
}

const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

/**
 * The command palette (recipes §7, board "Palette"): a combobox over a grouped listbox in the
 * overlay glass, over the scrim. It stays mounted while closed (hidden and inert), so opening
 * costs one attribute and a focus. Focus moves to the field on open and back to where it was on
 * close. Keys pressed inside never reach the page behind it.
 */
/**
 * Cuts the list's height back so it ends on the bottom of a whole row, when it is taller than the
 * room it has (its own maximum, or the palette's); else leaves it as the stylesheet sets it. Its
 * bottom padding becomes a margin while it is cut, so nothing of the next row shows in it.
 */
function wholeRows(el: HTMLElement): void {
  // Measured at its full room; where it was scrolled to is kept (growing could clamp it).
  const scrolled = el.scrollTop;
  el.style.maxHeight = "";
  el.style.paddingBottom = "";
  el.style.marginBottom = "";
  const room = el.clientHeight;
  if (el.scrollHeight <= room) return;
  const style = getComputedStyle(el);
  const padTop = Number.parseFloat(style.paddingTop) || 0;
  const padBottom = Number.parseFloat(style.paddingBottom) || 0;
  // Layout offsets from the list (positioned for it), not drawn boxes: the palette scales in as
  // it opens, and a drawn box would be measured scaled.
  let end = 0;
  for (const row of el.querySelectorAll<HTMLElement>(".sq-palette-option")) {
    if (row.offsetParent !== el) continue;
    const bottom = row.offsetTop + row.offsetHeight;
    if (bottom + padBottom > room + 0.5) break;
    end = bottom;
  }
  if (end > 0) {
    const box = style.boxSizing === "border-box" ? end + el.clientTop * 2 : end - padTop;
    el.style.paddingBottom = "0px";
    el.style.marginBottom = `${padBottom}px`;
    el.style.maxHeight = `${Math.floor(box)}px`;
  }
  el.scrollTop = scrolled;
}

export function CommandPalette({
  open,
  value,
  onValueChange,
  groups,
  match,
  onChoose,
  onClose,
  emptyText,
  label = "Command Palette",
  inputLabel = "Search items, collections, tags and commands",
  placeholder,
  footer,
  className,
  inputRef,
  pending = false,
  partial = false,
  onFocusLost,
  defaultActive,
  chips,
  onInputKeyDown,
}: CommandPaletteProps): ReactElement {
  const uid = useId();
  const listId = `${uid}-list`;
  const inputId = `${uid}-input`;
  const optionId = (id: string) => `${uid}-o-${id}`;
  const input = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const [activeId, setActiveId] = useState<string | null>(defaultActive ?? null);
  // Keys scroll the active row into view; the pointer never scrolls the list under itself.
  const scrollActive = useRef(false);

  const flat: PaletteOption[] = [];
  for (const g of groups) for (const o of g.options) flat.push(o);
  // The active row survives new results while it is among them; otherwise the first row is.
  const active = flat.find((o) => o.id === activeId) ?? flat[0] ?? null;

  // Open: remember where focus was and take it. Close: give it back, unless it has moved on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on opening and closing only.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    if (open) {
      const was = document.activeElement;
      if (!el.closest("[data-palette]")?.contains(was)) {
        returnTo.current = was instanceof HTMLElement && was !== document.body ? was : null;
      }
      // Each opening starts at the top, on the first row.
      setActiveId(defaultActive ?? null);
      if (list.current) list.current.scrollTop = 0;
      wasOpen.current = true;
      el.focus();
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const root = el.closest("[data-palette]");
    const at = document.activeElement;
    const back = returnTo.current;
    returnTo.current = null;
    if (root?.contains(at) || !at || at === document.body) {
      if (back?.isConnected) back.focus({ preventScroll: true });
      const now = document.activeElement;
      if (root?.contains(now)) (now as HTMLElement).blur();
      // What had focus is gone (or can no longer take it): the host says where focus goes. When
      // nothing had focus, nothing gets it.
      if (back && (!now || now === document.body || root?.contains(now))) onFocusLost?.();
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!scrollActive.current || !active) return;
    scrollActive.current = false;
    const el = list.current?.querySelector<HTMLElement>(`[id="${optionId(active.id)}"]`);
    el?.scrollIntoView({ block: "nearest" });
  });

  // A list taller than its room ends on a whole row above the footer, never half of one: its
  // height is cut back to the last row that fits whole, and the row after it waits under the
  // list's bottom padding (blank there). Measured on every render (the rows change as one types)
  // and when the window changes size.
  useLayoutEffect(() => {
    const el = list.current;
    if (el && open) wholeRows(el);
  });
  useEffect(() => {
    if (!open) return;
    const fit = () => {
      if (list.current) wholeRows(list.current);
    };
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open]);

  // Return pressed before the answer: choose once it has arrived; closing forgets it.
  const [chooseWhenReady, setChooseWhenReady] = useState(false);
  if (chooseWhenReady && !open) setChooseWhenReady(false);
  useEffect(() => {
    if (!chooseWhenReady || pending || partial || !open) return;
    setChooseWhenReady(false);
    // Out of the effect: a choice closes the palette synchronously (and hands focus back) before
    // it acts, which React cannot do from inside an effect.
    const choice = active;
    if (choice) queueMicrotask(() => onChoose(choice));
  }, [chooseWhenReady, pending, partial, open, active, onChoose]);

  const move = (by: 1 | -1) => {
    // Going through the list takes a Return that still waits back: nothing opens by itself.
    setChooseWhenReady(false);
    if (flat.length === 0) return;
    const at = active ? flat.indexOf(active) : -1;
    const next = flat[Math.max(0, Math.min(flat.length - 1, at + by))];
    if (next) {
      scrollActive.current = true;
      setActiveId(next.id);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Nothing typed here acts on the page behind (the shell listens on the window).
    e.stopPropagation();
    if (composing(e)) return;
    if (onInputKeyDown && e.target === input.current) {
      onInputKeyDown(e);
      if (e.defaultPrevented) return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.repeat) return;
      if (pending || (partial && !active)) setChooseWhenReady(true);
      else if (active) onChoose(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab") {
      // Focus stays in the field: the palette is modal and the list is driven from it.
      e.preventDefault();
    }
  };

  const empty = flat.length === 0;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keeps the palette's keys from the page behind.
    <div
      className={cx("sq-palette-layer", className)}
      data-palette=""
      data-open={open ? "" : undefined}
      inert={!open}
      onKeyDown={onKeyDown}
    >
      <div className="sq-palette-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="sq-palette-frame">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={label}
          className="sq-glass sq-palette"
          data-material="overlay"
        >
          {/* Named, as the label would else be that of the first chip's button. */}
          <label className="sq-palette-field" htmlFor={inputId}>
            <span className="sq-palette-search-icon">
              <Icon icon={Search} size={20} />
            </span>
            {chips}
            <input
              ref={(el) => {
                input.current = el;
                if (typeof inputRef === "function") inputRef(el);
                else if (inputRef) inputRef.current = el;
              }}
              id={inputId}
              type="search"
              className="sq-palette-input"
              role="combobox"
              aria-label={inputLabel}
              aria-expanded={!empty}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={active ? optionId(active.id) : undefined}
              placeholder={placeholder}
              value={value}
              onChange={(e) => onValueChange(e.target.value)}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {value ? (
              <button
                type="button"
                className="sq-unbutton sq-search-clear sq-reach"
                aria-label="Clear Search"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onValueChange("");
                  input.current?.focus();
                }}
              >
                <Icon icon={X} size={10} />
              </button>
            ) : null}
            <Kbd variant="key" aria-hidden="true">
              esc
            </Kbd>
          </label>
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-label="Results"
            className="sq-palette-list"
          >
            {groups.map((g) => (
              // biome-ignore lint/a11y/useSemanticElements: a group inside a listbox, not a fieldset.
              <div key={g.id} role="group" aria-labelledby={`${uid}-g-${g.id}`}>
                <div id={`${uid}-g-${g.id}`} className="sq-palette-group" role="presentation">
                  {g.label}
                  {g.clear ? (
                    <button
                      type="button"
                      className="sq-unbutton sq-palette-clear"
                      aria-label={g.clear.label}
                      tabIndex={-1}
                      // The field keeps the focus.
                      onPointerDown={(e) => e.preventDefault()}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => e.detail <= 1 && g.clear?.onClear()}
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
                {g.options.map((o) => {
                  const on = o === active;
                  return (
                    // Options are never focused: the field keeps focus and points at the active
                    // one (aria-activedescendant), and its keys drive the list.
                    // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the field.
                    // biome-ignore lint/a11y/useFocusableInteractive: see above.
                    <div
                      key={o.id}
                      id={optionId(o.id)}
                      role="option"
                      aria-selected={on}
                      aria-checked={o.checked}
                      className="sq-palette-option"
                      data-compact={o.compact ? "" : undefined}
                      onPointerMove={() => {
                        if (activeId !== o.id) setActiveId(o.id);
                      }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onChoose(o)}
                    >
                      {o.leading}
                      {o.subtitle ? (
                        <span className="sq-palette-text">
                          <Title text={o.title} match={o.plain ? undefined : match} />
                          <span className="sq-palette-subtitle">{o.subtitle}</span>
                        </span>
                      ) : (
                        <Title text={o.title} match={o.plain ? undefined : match} />
                      )}
                      {o.checked ? (
                        <span className="sq-palette-end">
                          <span className="sq-menu-check" aria-hidden="true">
                            <Icon icon={Check} size={14} />
                          </span>
                        </span>
                      ) : o.shortcut ? (
                        <span className="sq-palette-end">
                          <span className="sq-kbd-group" aria-hidden="true">
                            {o.shortcut.map((k) => (
                              <Kbd key={k} variant="key">
                                {k}
                              </Kbd>
                            ))}
                          </span>
                        </span>
                      ) : o.detail ? (
                        <span className="sq-palette-end">{o.detail}</span>
                      ) : on && o.hint ? (
                        <span className="sq-palette-end" aria-hidden="true">
                          {o.hint}
                          <Kbd variant="key">↵</Kbd>
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {/* Outside the listbox (only options and groups belong in it), and always mounted, so
              a screen reader hears "no results" once when it appears, never per keystroke. */}
          <div className="sq-palette-status" role="status">
            {empty && emptyText ? <div className="sq-palette-empty">{emptyText}</div> : null}
          </div>
          {footer ? <div className="sq-palette-footer">{footer}</div> : null}
        </div>
      </div>
    </div>
  );
}

/** One hint in the footer: key caps, then what they do. */
export function PaletteHint({
  keys,
  children,
}: {
  keys: readonly string[];
  children: ReactNode;
}): ReactElement {
  return (
    <span className="sq-palette-hint">
      {keys.map((k) => (
        <Kbd key={k} variant="key" aria-hidden="true">
          {k}
        </Kbd>
      ))}
      {children}
    </span>
  );
}

/** The 36 px thumbnail of a save: its dominant colour, with the image over it once loaded. */
export function PaletteThumb({
  color,
  src,
  pictureStyle,
}: {
  color?: string | undefined;
  src?: string | undefined;
  /** How the picture lies on its color, where it does not cover it. */
  pictureStyle?: CSSProperties | undefined;
}): ReactElement {
  return (
    <span className="sq-palette-thumb" style={color ? { background: color } : undefined}>
      {src ? (
        <img src={src} alt="" decoding="async" draggable={false} style={pictureStyle} />
      ) : null}
    </span>
  );
}

/** The icon tile at the start of a row: 36 px, or 28 px for a compact (command) row. */
export function PaletteTile({
  children,
  compact,
}: {
  children: ReactNode;
  compact?: boolean;
}): ReactElement {
  return (
    <span className="sq-palette-tile" data-compact={compact ? "" : undefined} aria-hidden="true">
      {children}
    </span>
  );
}
