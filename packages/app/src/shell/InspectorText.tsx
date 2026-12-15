// The Inspector's "Text in Picture" (round 12, board 2): the text Squurl read in a picture, as
// recognized, line breaks kept, stopping after five lines with "Show All · n words". Copy puts all
// of it on the clipboard. While a still picture is being read, one muted line says so; with no
// text, or when reading failed, there is no section. The text comes from outside: it is shown as
// text only (never markup, never a link), with its own direction, apart from the interface's.
import type { Item } from "@squurl/api/types";
import type { ImageTextStore, ImageTextValue } from "@squurl/data";
import { Icon, Tooltip, useToast } from "@squurl/ui";
import { Copy, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { copyText } from "./clipboard.ts";
import { languagesLine, showAllLabel, shownText, stopsByLines, wordCount } from "./imageText.ts";

const unsubscribed = () => () => {};

/** A held Return presses a button once: the keys it repeats are not more presses. */
function heldReturn(e: KeyboardEvent): void {
  if (e.key === "Enter" && e.repeat) e.preventDefault();
}

export function InspectorText({
  item,
  texts,
}: {
  item: Item;
  /** The data layer's texts (the shell's library); without it the section never shows text. */
  texts?: ImageTextStore | null | undefined;
}): ReactElement | null {
  const read = item.analysis === "done" && (item.imageTextLength ?? 0) > 0;
  // Read once per focus: when the item shows, and when its reading finishes while it shows.
  useEffect(() => {
    if (read) void texts?.load([item.id]);
  }, [texts, item.id, read]);
  const known = () => texts?.get(item.id);
  const state = useSyncExternalStore(texts?.subscribe ?? unsubscribed, known, known);
  const value = read && state?.status === "text" ? state.value : null;
  // A text with nothing left to show once cleaned (only spaces, breaks or invisible characters) is
  // no text: no section.
  const shown = useMemo(() => (value ? shownText(value.text) : ""), [value]);
  if (value && shown) return <TextSection key={item.id} value={value} shown={shown} />;
  if (item.analysis === "pending" && item.kind === "image") {
    return (
      <section className="sq-sheet-section">
        <h3>Text in Picture</h3>
        <p className="sq-shell-text-muted">Reading the text in this picture…</p>
      </section>
    );
  }
  return null;
}

function TextSection({ value, shown }: { value: ImageTextValue; shown: string }): ReactElement {
  const toasts = useToast();
  const [seen, setSeen] = usePreference(PREFERENCES.imageTextSeen);
  const words = useMemo(() => wordCount(shown), [shown]);
  const languages = useMemo(() => languagesLine(value.languages), [value.languages]);
  const [open, setOpen] = useState(false);
  // Lines that wrap count toward the five as well: measured while the text is stopped.
  const [wraps, setWraps] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const textId = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again for another text.
  useLayoutEffect(() => {
    const el = text.current;
    if (open || !el) return;
    setWraps(el.scrollHeight > el.clientHeight + 1);
  }, [shown, open]);
  const stops = stopsByLines(shown) || wraps;

  const copy = () => {
    // All of the text, whatever shows; a refusal is said here, once, wherever the copy went.
    void copyText(shown, { saysItself: true }).then((ok) => {
      toasts.add({ title: ok ? "Copied the text" : "Could not copy" });
    });
  };

  return (
    <section className="sq-sheet-section">
      <div className="sq-shell-section-head">
        <h3>Text in Picture</h3>
        <button
          ref={copyButton}
          type="button"
          className="sq-unbutton sq-shell-text-action sq-shell-text-copy"
          onClick={(e) => {
            // A double click copies once: its second click is not another copy.
            if (e.detail <= 1) copy();
          }}
          onKeyDown={heldReturn}
        >
          <Icon icon={Copy} size={12} />
          Copy
        </button>
      </div>
      {seen ? null : (
        <div className="sq-shell-once">
          <p>
            Squurl reads the text in your pictures on this Mac. Nothing is sent anywhere to do it.
          </p>
          <Tooltip content="Dismiss">
            <button
              type="button"
              className="sq-unbutton sq-shell-once-close"
              aria-label="Dismiss"
              onClick={(e) => {
                // Closed for good. Focus that was on the × goes to Copy, not to the page.
                const focused = document.activeElement === e.currentTarget;
                setSeen(true);
                if (focused) copyButton.current?.focus();
              }}
            >
              <Icon icon={X} size={12} />
            </button>
          </Tooltip>
        </div>
      )}
      <p
        ref={text}
        id={textId}
        className="sq-shell-image-text"
        dir="auto"
        data-stopped={open ? undefined : ""}
      >
        {shown}
      </p>
      {stops ? (
        <button
          type="button"
          className="sq-unbutton sq-shell-text-action"
          aria-expanded={open}
          aria-controls={textId}
          onClick={(e) => {
            if (e.detail <= 1) setOpen((o) => !o);
          }}
          onKeyDown={heldReturn}
        >
          {open ? "Show Less" : showAllLabel(words)}
        </button>
      ) : null}
      {languages ? <p className="sq-shell-text-muted">{languages}</p> : null}
    </section>
  );
}
