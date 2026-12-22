// The list the Inspector's tag and collection fields open (round 10): a combobox's
// listbox in the menu's overlay recipe (§14). Focus stays in the field; arrows move the
// highlight, Return takes it, a pointer takes a row without taking focus from the field.
import { type KeyboardEvent, type ReactElement, type ReactNode, useId, useState } from "react";

export interface PickOption {
  key: string;
  label: ReactNode;
  /** Shown at the right: a count, a tick. */
  trail?: ReactNode;
  lead?: ReactNode;
  /** A rule above this row. */
  rule?: boolean;
  /** A heading above this row, for it and those after it. */
  group?: string;
  /** The row's name for assistive technology, when the label is not plain text. */
  name?: string;
  selected?: boolean;
  /** `by` is the key or the click that chose it. */
  choose(by: { shiftKey: boolean }): void;
}

export interface PickList {
  id: string;
  active: number;
  setActive(i: number): void;
  /** Arrow keys and Return; returns whether the key was taken. */
  onKey(e: KeyboardEvent, options: readonly PickOption[]): boolean;
  /** Props for the field that drives the list (a combobox). */
  fieldProps(options: readonly PickOption[], open: boolean): Record<string, unknown>;
}

export function usePickList(): PickList {
  const id = useId();
  const [active, setActive] = useState(0);
  return {
    id,
    active,
    setActive,
    onKey(e, options) {
      if (options.length === 0) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setActive((Math.min(active, options.length - 1) + step + options.length) % options.length);
        return true;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        // A held Return sends its command once.
        if (!e.repeat) options[Math.min(active, options.length - 1)]?.choose(e);
        return true;
      }
      return false;
    },
    fieldProps(options, open) {
      const shown = open && options.length > 0;
      return {
        role: "combobox",
        "aria-autocomplete": "list",
        "aria-expanded": shown,
        "aria-controls": shown ? `${id}-list` : undefined,
        "aria-activedescendant": shown
          ? `${id}-${Math.min(active, options.length - 1)}`
          : undefined,
      };
    },
  };
}

export function PickListBox({
  list,
  options,
  label,
  top,
  className,
}: {
  list: PickList;
  options: readonly PickOption[];
  label: string;
  /** Where the list starts, from the top of the element it is placed in; else its class says. */
  top?: number;
  className?: string;
}): ReactElement {
  const at = Math.min(list.active, options.length - 1);
  return (
    <div
      className={`sq-glass sq-menu sq-shell-picklist ${className ?? ""}`}
      data-material="overlay"
      style={top === undefined ? undefined : { top }}
    >
      {options.length > 0 ? (
        <div role="listbox" id={`${list.id}-list`} aria-label={label}>
          {options.map((o, i) => (
            <div key={o.key} role="presentation">
              {o.rule ? <div className="sq-menu-separator" role="presentation" /> : null}
              {o.group ? <div className="sq-menu-group-label">{o.group}</div> : null}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the field. */}
              {/* biome-ignore lint/a11y/useFocusableInteractive: focus stays in the field. */}
              <div
                id={`${list.id}-${i}`}
                role="option"
                aria-selected={i === at}
                {...(o.selected === undefined ? {} : { "aria-checked": o.selected })}
                {...(o.name ? { "aria-label": o.name } : {})}
                className="sq-menu-item"
                data-highlighted={i === at ? "" : undefined}
                onPointerDown={(e) => e.preventDefault()}
                onPointerMove={() => i !== at && list.setActive(i)}
                onClick={(e) => o.choose(e)}
              >
                {o.lead}
                <span className="sq-menu-label">{o.label}</span>
                {o.trail === undefined ? null : <span className="sq-menu-shortcut">{o.trail}</span>}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The shown name with the typed text in bold where it first appears (round 10). */
export function marked(name: string, typed: string): ReactNode {
  const t = typed.trim().toLowerCase();
  const at = t ? name.toLowerCase().indexOf(t) : -1;
  if (at < 0) return name;
  return (
    <>
      {name.slice(0, at)}
      <b>{name.slice(at, at + t.length)}</b>
      {name.slice(at + t.length)}
    </>
  );
}
