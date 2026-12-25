// The open list of a PickList (PickList.tsx), as its fields draw it.

import { MenuRows } from "@squurl/ui";
import type { ReactElement } from "react";
import type { PickList, PickOption } from "./PickList.tsx";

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
        <MenuRows role="listbox" id={`${list.id}-list`} aria-label={label}>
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
        </MenuRows>
      ) : null}
    </div>
  );
}
