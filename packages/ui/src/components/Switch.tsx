import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ReactElement } from "react";
import { cx } from "./util.tsx";

export interface SwitchProps {
  /** Visible label; also the accessible name. */
  label: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  name?: string;
  className?: string;
  "data-preview"?: string | undefined;
}

/**
 * A true on/off with consequence (recipes §9), such as Allow agents. On is Ember. A real
 * `<button role="switch">`; Space and Enter toggle it.
 */
export function Switch({
  label,
  checked,
  defaultChecked,
  onCheckedChange,
  disabled,
  name,
  className,
  "data-preview": preview,
}: SwitchProps): ReactElement {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is the Base UI switch inside.
    <label className={cx("sq-switch-field", className)}>
      <BaseSwitch.Root
        className="sq-unbutton sq-switch"
        render={<button type="button" />}
        nativeButton
        {...(checked === undefined ? {} : { checked })}
        {...(defaultChecked === undefined ? {} : { defaultChecked })}
        {...(onCheckedChange ? { onCheckedChange: (next: boolean) => onCheckedChange(next) } : {})}
        disabled={disabled ?? false}
        {...(name ? { name } : {})}
        data-preview={preview}
      >
        <BaseSwitch.Thumb className="sq-switch-thumb" />
      </BaseSwitch.Root>
      {label}
    </label>
  );
}
