import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { type ReactElement, useRef } from "react";

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** A change is on its way: the switch keeps focus and stays as it is. */
  busy?: boolean;
  /** The second click of a double click and a held Return are not further changes. */
  once?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-busy"?: true | undefined;
  "data-preview"?: string | undefined;
}

/**
 * A true on/off with consequence (recipes §9), such as Allow agents. On is Ember. A real
 * `<button role="switch">`; Space and Enter toggle it. The caller names it.
 */
export function Switch({
  checked,
  defaultChecked,
  onCheckedChange,
  disabled = false,
  busy = false,
  once = false,
  "data-preview": preview,
  ...aria
}: SwitchProps): ReactElement {
  const repeated = useRef(false);
  return (
    <BaseSwitch.Root
      {...aria}
      className="sq-unbutton sq-switch"
      render={<button type="button" />}
      nativeButton
      {...(checked === undefined ? {} : { checked })}
      {...(defaultChecked === undefined ? {} : { defaultChecked })}
      disabled={disabled}
      readOnly={busy}
      data-preview={preview}
      onClickCapture={(e) => {
        repeated.current = once && e.detail > 1;
      }}
      onKeyDown={(e) => {
        if (once && e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
      }}
      onCheckedChange={(next: boolean) => {
        if (!busy && !repeated.current) onCheckedChange?.(next);
      }}
    >
      <BaseSwitch.Thumb className="sq-switch-thumb" />
    </BaseSwitch.Root>
  );
}
