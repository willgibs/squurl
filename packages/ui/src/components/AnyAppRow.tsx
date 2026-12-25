import { type KeyboardEvent, type ReactElement, useEffect, useRef, useState } from "react";
import { Button } from "./Button.tsx";
import { KeyCombo } from "./Kbd.tsx";

/** A key with its modifiers, as `KeyboardEvent.code` names it. */
export interface PressedKeys {
  code: string;
  modifiers: ("control" | "option" | "shift" | "command")[];
}

export interface AnyAppRowProps {
  /** The key caps of the shortcut; null while there is none. */
  keys: readonly string[] | null;
  /** The keys are Squurl's now. */
  works: boolean;
  /** Offered while there is none: its caps, and what taking it does. */
  suggestion: { keys: readonly string[]; onUse: () => void };
  /** Why the last one pressed was not taken. */
  refused: "key" | "modifier" | "apps" | "system" | "refused" | null;
  /** The next keys pressed are the shortcut, until they are, or until this is called off. */
  recording: boolean;
  onRecord: (on: boolean) => void;
  onPress: (keys: PressedKeys) => void;
  onClear: () => void;
}

const REFUSED: Record<NonNullable<AnyAppRowProps["refused"]>, string> = {
  key: "That key cannot be used. Press another shortcut.",
  modifier: "A shortcut here needs ⌘ or ⌃. Press another one.",
  apps: "Nearly every app uses that shortcut. Press another one.",
  system: "macOS uses that shortcut itself. Press another one.",
  refused: "macOS did not give Squurl that shortcut. Press another one.",
};
const MODIFIER = /^(Control|Shift|Alt|Meta|OS|Fn|CapsLock)/;

/** What the row says under its title. */
export function anyAppLine(p: Pick<AnyAppRowProps, "keys" | "works" | "refused" | "recording">) {
  if (p.recording)
    return p.refused ? REFUSED[p.refused] : "Press the shortcut, or Esc to leave it.";
  if (!p.keys) return "A shortcut opens a small panel over the app you are in: search, copy, drag.";
  if (!p.works) return "macOS did not give Squurl this shortcut. Choose another one.";
  return "Works while Squurl is running, also with its window closed. No other app gets these keys.";
}

/** The shortcut for Squurl from any app: off, being pressed, on, or not given. */
export function AnyAppRow(props: AnyAppRowProps): ReactElement {
  const { keys, recording, onRecord } = props;
  const recorder = useRef<HTMLButtonElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const [was, setWas] = useState(recording);
  useEffect(() => {
    if (recording === was) return;
    setWas(recording);
    // The keyboard goes where the row goes on: to what hears the keys, and back.
    (recording ? recorder : change).current?.focus();
  }, [recording, was]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    // Every other key is for the shortcut: not for Settings, the window or the menu bar.
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat || MODIFIER.test(e.code)) return;
    const modifiers: PressedKeys["modifiers"] = [];
    if (e.ctrlKey) modifiers.push("control");
    if (e.altKey) modifiers.push("option");
    if (e.shiftKey) modifiers.push("shift");
    if (e.metaKey) modifiers.push("command");
    if (e.key === "Escape" && modifiers.length === 0) onRecord(false);
    else props.onPress({ code: e.code, modifiers });
  };
  return (
    <div className="sq-settings-row">
      <div className="sq-settings-row-text">
        <span className="sq-settings-row-title">Squurl from any app</span>
        <span className="sq-settings-row-detail" role={recording ? "status" : undefined}>
          {anyAppLine(props)}
        </span>
      </div>
      {recording ? (
        <button
          ref={recorder}
          type="button"
          className="sq-unbutton sq-settings-recorder"
          onKeyDown={onKeyDown}
          onBlur={() => onRecord(false)}
        >
          Press Keys…
        </button>
      ) : keys ? (
        <span className="sq-settings-actions">
          <span className="sq-settings-keys" data-off={props.works ? undefined : ""}>
            <KeyCombo keys={[...keys]} label={spoken(keys)} />
          </span>
          <Button ref={change} size="sm" onClick={() => onRecord(true)}>
            Change…
          </Button>
          <Button size="sm" onClick={props.onClear}>
            Turn Off
          </Button>
        </span>
      ) : (
        <span className="sq-settings-actions">
          <Button ref={change} size="sm" variant="quiet" onClick={() => onRecord(true)}>
            Choose Shortcut…
          </Button>
          <Button
            size="sm"
            aria-label={`Use ${spoken(props.suggestion.keys)}`}
            onClick={props.suggestion.onUse}
          >
            Use {props.suggestion.keys.join(" ")}
          </Button>
        </span>
      )}
    </div>
  );
}

const SPOKEN: Record<string, string> = {
  "⌃": "Control",
  "⌥": "Option",
  "⇧": "Shift",
  "⌘": "Command",
};
const spoken = (keys: readonly string[]) => keys.map((k) => SPOKEN[k] ?? k).join(" ");
