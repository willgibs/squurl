import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { type ReactElement, useState } from "react";
import { cx } from "./util.tsx";

export interface SegmentOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SegmentedControlProps {
  options: SegmentOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Accessible name of the group. */
  label: string;
  disabled?: boolean;
  className?: string;
}

/**
 * A graded choice (recipes §10): exactly one segment is pressed. Arrow keys move between
 * segments, Space or Enter presses one. Built on Base UI's ToggleGroup, so it stays a group of
 * real buttons with `aria-pressed`.
 */
export function SegmentedControl({
  options,
  value,
  defaultValue,
  onValueChange,
  label,
  disabled,
  className,
}: SegmentedControlProps): ReactElement {
  const [inner, setInner] = useState(defaultValue ?? options[0]?.value ?? "");
  const selected = value ?? inner;
  return (
    <ToggleGroup
      aria-label={label}
      className={cx("sq-segmented", className)}
      value={[selected]}
      disabled={disabled ?? false}
      onValueChange={(next) => {
        // A pressed segment cannot be unpressed: one choice always holds.
        const picked = next[0];
        if (picked === undefined || picked === selected) return;
        if (value === undefined) setInner(picked);
        onValueChange?.(picked);
      }}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          disabled={option.disabled ?? false}
          className="sq-unbutton sq-segment"
        >
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
