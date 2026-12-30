import { Search, X } from "lucide-react";
import {
  type ChangeEvent,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useId,
  useRef,
  useState,
} from "react";
import { Glass } from "./Glass.tsx";
import { Kbd } from "./Kbd.tsx";
import { cx, Icon } from "./util.tsx";

export interface SearchFieldProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Accessible name of the field. */
  label: string;
  placeholder?: string;
  /** The key hint shown while the field is empty, e.g. "⌘K". */
  shortcut?: string;
  /** Tokens inside the field, before the text (a chosen colour, say). */
  children?: ReactNode;
  /** Run by the clear button after the text; given, the button shows without text too (a token). */
  onClear?: (() => void) | undefined;
  /** Between the text and the clear button: what can be done with the search. */
  action?: ReactNode;
  className?: string;
  /** The capsule itself, whose children are what stands in it. */
  rootRef?: Ref<HTMLElement>;
  inputRef?: Ref<HTMLInputElement>;
  /** What else the field is and answers to: a combobox over a list, say. */
  inputProps?: Omit<
    ComponentPropsWithoutRef<"input">,
    "id" | "type" | "className" | "value" | "defaultValue" | "onChange" | "onKeyDown"
  >;
  /** Each key pressed in the capsule, before the capsule's own answer (Escape clears the text). */
  onKeys?: (e: KeyboardEvent<HTMLElement>) => void;
  /** In the page, so that it can take the focus, but not reached by Tab and not read out. */
  shut?: boolean;
  "data-preview"?: string | undefined;
}

/**
 * The search capsule. A real `<input type="search">`; the system clear button is
 * hidden and a neutral one appears once there is text (or `onClear`). Escape clears the text.
 */
export function SearchField({
  value,
  defaultValue = "",
  onValueChange,
  label,
  placeholder,
  shortcut,
  children,
  onClear,
  action,
  className,
  rootRef,
  inputRef,
  inputProps,
  onKeys,
  shut = false,
  "data-preview": preview,
}: SearchFieldProps): ReactElement {
  const [inner, setInner] = useState(defaultValue);
  const text = value ?? inner;
  const own = useRef<HTMLInputElement | null>(null);
  // The capsule is the label of its field, and says so: else it would be that of the first button in
  // it, a chip's, which a click beside the chips would press.
  const id = useId();

  const set = (next: string) => {
    if (value === undefined) setInner(next);
    onValueChange?.(next);
  };
  const clear = () => {
    set("");
    onClear?.();
    own.current?.focus();
  };

  return (
    <Glass
      ref={rootRef ?? null}
      as="label"
      htmlFor={id}
      className={cx("sq-search", className)}
      aria-hidden={shut || undefined}
      data-preview={preview}
      // React also brings the keys of a menu that a chip opened, which stands elsewhere in the page.
      onKeyDownCapture={(e) => {
        if (e.currentTarget.contains(e.target as Node)) onKeys?.(e);
      }}
    >
      <span className="sq-search-icon">
        <Icon icon={Search} />
      </span>
      {children}
      <input
        {...inputProps}
        tabIndex={shut ? -1 : inputProps?.tabIndex}
        ref={(el) => {
          own.current = el;
          if (typeof inputRef === "function") inputRef(el);
          else if (inputRef) inputRef.current = el;
        }}
        id={id}
        type="search"
        className="sq-search-input"
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onChange={(e: ChangeEvent<HTMLInputElement>) => set(e.target.value)}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
          if (e.key === "Escape" && text) {
            e.preventDefault();
            set("");
          }
        }}
        autoComplete="off"
        spellCheck={false}
      />
      {action}
      {text || onClear ? (
        <button
          type="button"
          className="sq-unbutton sq-search-clear sq-reach"
          aria-label="Clear Search"
          tabIndex={shut ? -1 : undefined}
          onClick={clear}
        >
          <Icon icon={X} size={12} />
        </button>
      ) : shortcut ? (
        <Kbd aria-hidden="true">{shortcut}</Kbd>
      ) : null}
    </Glass>
  );
}
