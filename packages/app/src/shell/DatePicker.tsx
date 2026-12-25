// Round 13, board 1 (A): "Choose Dates…" turns the `added:` list into this picker in place: two
// typed fields beside one month. The days, their words and their reading come from
// `@squurl/data` (conditions.ts); this file only shows them and takes the keys.
import {
  addDays,
  type DateSpan,
  type Day,
  dateMistake,
  dayName,
  dayOf,
  dayParts,
  dayText,
  monthDays,
  monthTitle,
  ordered,
  parseDay,
  type SearchClock,
  today,
  weekdayLetters,
} from "@squurl/data";
import { Button, Icon, Kbd } from "@squurl/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const HINT = "Type a date or pick one. Leave From empty for “until”, or To for “since”.";
type End = "from" | "to";

/** The same day of the month `n` months on, or the month's last day when it is shorter. */
function monthsOn(day: Day, n: number): Day {
  const [y, m, d] = dayParts(day);
  const last = dayParts(dayOf(y, m + n + 1, 0))[2];
  return dayOf(y, m + n, Math.min(d, last));
}

/** Where an arrow or Page key moves the month's focus from `day`, or null for another key. */
function stepOf(key: string, day: Day): Day | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(day, -1);
    case "ArrowRight":
      return addDays(day, 1);
    case "ArrowUp":
      return addDays(day, -7);
    case "ArrowDown":
      return addDays(day, 7);
    case "PageUp":
      return monthsOn(day, -1);
    case "PageDown":
      return monthsOn(day, 1);
    default:
      return null;
  }
}

export function DatePicker(p: {
  initial: DateSpan;
  clock: SearchClock;
  onAdd(span: DateSpan): void;
  onBack(): void;
  /** Focus left the picker, to `to` (null when it left the page). */
  onLeave(to: Element | null): void;
}): ReactElement {
  const { clock } = p;
  const id = useId();
  const [text, setText] = useState<Record<End, string>>(() => ({
    from: p.initial.from ? dayText(p.initial.from, clock) : "",
    to: p.initial.to ? dayText(p.initial.to, clock) : "",
  }));
  const [mistake, setMistake] = useState<End | null>(null);
  const read = (end: End) => (text[end].trim() ? parseDay(text[end], clock) : null);
  const from = read("from");
  const to = read("to");
  const [cursor, setCursor] = useState<Day>(() => from ?? to ?? today(clock));
  const [y, m] = dayParts(cursor);
  // The field that last had focus: a day chosen in the month goes there (From at first).
  const last = useRef<End>("from");
  const fields = { from: useRef<HTMLInputElement>(null), to: useRef<HTMLInputElement>(null) };
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  // As wide as drawn, and inside the window: it moves left when the capsule sits far right.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    el.style.left = "";
    const over = el.getBoundingClientRect().right - (window.innerWidth - 8);
    if (over > 0) el.style.left = `${-over}px`;
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: From takes focus once, on opening.
  useEffect(() => fields.from.current?.focus(), []);
  // The month's one Tab stop follows the arrows.
  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus();
  });

  const edit = (end: End, value: string) => {
    setText((t) => ({ ...t, [end]: value }));
    if (mistake === end) setMistake(null);
    const day = value.trim() ? parseDay(value, clock) : null;
    if (day) setCursor(day);
  };
  const add = () => {
    const f = text.from.trim();
    const t = text.to.trim();
    if (!f && !t) return;
    const pf = f ? parseDay(f, clock) : null;
    const pt = t ? parseDay(t, clock) : null;
    if (f && !pf) return setMistake("from");
    if (t && !pt) return setMistake("to");
    p.onAdd(ordered({ ...(pf ? { from: pf } : {}), ...(pt ? { to: pt } : {}) }));
  };
  const pick = (day: Day) => {
    const end = last.current;
    edit(end, dayText(day, clock));
    setCursor(day);
    if (end === "from") {
      last.current = "to";
      fields.to.current?.focus();
    }
  };
  const move = (day: Day) => {
    moved.current = true;
    setCursor(day);
  };
  const onGridKey = (e: KeyboardEvent) => {
    const next = stepOf(e.key, cursor);
    if (!next) return;
    e.preventDefault();
    move(next);
  };
  const onFieldKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (!e.repeat) add();
  };
  const span = ordered({ ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const field = (end: End, label: string) => (
    <>
      <label className="sq-shell-dates-label" htmlFor={`${id}-${end}`}>
        {label}
      </label>
      <input
        ref={fields[end]}
        id={`${id}-${end}`}
        className="sq-shell-input"
        value={text[end]}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={`${id}-hint`}
        aria-invalid={mistake === end ? true : undefined}
        onFocus={() => {
          last.current = end;
        }}
        onChange={(e) => edit(end, e.target.value)}
        onKeyDown={onFieldKey}
      />
    </>
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape anywhere goes back to the presets.
    <div
      ref={root}
      className="sq-glass sq-menu sq-shell-suggest sq-shell-dates"
      data-material="overlay"
      // A pointer leaves focus in the field it was in, except on the fields themselves.
      onPointerDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        p.onBack();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) p.onLeave(e.relatedTarget);
      }}
    >
      <div className="sq-menu-group-label sq-shell-dates-head">
        <button
          type="button"
          className="sq-unbutton sq-shell-dates-nav sq-reach"
          aria-label="Back"
          tabIndex={-1}
          onClick={p.onBack}
        >
          <Icon icon={ChevronLeft} size={14} />
        </button>
        Added: choose dates
      </div>
      <div className="sq-shell-dates-body">
        <div className="sq-shell-dates-fields">
          {field("from", "From")}
          {field("to", "To")}
          <p id={`${id}-hint`} className="sq-shell-dates-hint" aria-live="polite">
            {mistake ? dateMistake(clock) : HINT}
          </p>
        </div>
        <div className="sq-shell-dates-month">
          <div className="sq-shell-dates-title">
            <span id={`${id}-month`}>{monthTitle(y, m, clock)}</span>
            <button
              type="button"
              className="sq-unbutton sq-shell-dates-nav sq-reach"
              aria-label="Previous Month"
              tabIndex={-1}
              onClick={() => setCursor(monthsOn(cursor, -1))}
            >
              <Icon icon={ChevronLeft} size={14} />
            </button>
            <button
              type="button"
              className="sq-unbutton sq-shell-dates-nav sq-reach"
              aria-label="Next Month"
              tabIndex={-1}
              onClick={() => setCursor(monthsOn(cursor, 1))}
            >
              <Icon icon={ChevronRight} size={14} />
            </button>
          </div>
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would bring its own box. */}
          <div
            ref={grid}
            className="sq-shell-dates-grid"
            role="group"
            aria-labelledby={`${id}-month`}
            onKeyDown={onGridKey}
          >
            {weekdayLetters(clock).map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two weekdays share a letter.
              <span key={`w${i}`} className="sq-shell-dates-weekday" aria-hidden="true">
                {w}
              </span>
            ))}
            {monthDays(y, m, clock).map((day, i) =>
              day === null ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: the blanks before the first day.
                <span key={`b${i}`} />
              ) : (
                <button
                  key={day}
                  type="button"
                  className="sq-unbutton sq-shell-dates-day"
                  tabIndex={day === cursor ? 0 : -1}
                  aria-label={dayName(day, clock)}
                  aria-pressed={day === span.from || day === span.to}
                  data-start={day === span.from ? "" : undefined}
                  data-end={day === span.to ? "" : undefined}
                  data-between={
                    span.from && span.to && day > span.from && day < span.to ? "" : undefined
                  }
                  onFocus={() => setCursor(day)}
                  onClick={() => pick(day)}
                >
                  <span>{dayParts(day)[2]}</span>
                </button>
              ),
            )}
          </div>
        </div>
        {/* After the month, so Tab goes From, To, the month, Add. */}
        <Button
          variant="ink"
          size="sm"
          className="sq-shell-dates-add"
          disabled={!text.from.trim() && !text.to.trim()}
          onClick={(e) => e.detail <= 1 && add()}
        >
          Add
        </Button>
      </div>
      <div className="sq-shell-suggest-foot" aria-hidden="true">
        <Kbd variant="key">↵</Kbd> Add <Kbd variant="key">⇥</Kbd> Next <Kbd variant="key">←</Kbd>
        <Kbd variant="key">→</Kbd>
        <Kbd variant="key">↑</Kbd>
        <Kbd variant="key">↓</Kbd> Day <Kbd variant="key">⇞</Kbd>
        <Kbd variant="key">⇟</Kbd> Month <Kbd variant="key">esc</Kbd> Back
      </div>
    </div>
  );
}
