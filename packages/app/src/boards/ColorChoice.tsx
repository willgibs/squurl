// The choice of a color on a board, over the bar: the colors the board has, those of its pictures,
// and a field for six digits. Never the system's color window: a board's colors come from what is
// on it.
import type { HexColor } from "@squurl/api/types";
import { type BoardDoc, colorName, colorWords } from "@squurl/canvas";
import type { ItemRecords } from "@squurl/data";
import { PopoverContent, SwatchButton } from "@squurl/ui";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useId,
  useMemo,
  useState,
} from "react";
import { COLOR_COLUMNS, colorChoices, typedHex } from "./colors.ts";

export interface ColorChoiceProps {
  doc: BoardDoc;
  records: ItemRecords;
  /** The color it has now. */
  value: string | undefined;
  onPick(color: HexColor): void;
  /** For words, which have an ink of their own: which one it is, unless they have a color. */
  ink?: { now: "plain" | "gray" | null; onPick(ink: "plain" | "gray"): void } | undefined;
  finalFocus(): HTMLElement;
}

export function ColorChoice(p: ColorChoiceProps): ReactElement {
  const { doc, records, value, onPick, ink } = p;
  const choices = useMemo(() => colorChoices(doc, (id) => records.get(id)), [doc, records]);
  const now = value?.toLowerCase();
  const swatches = (label: string, colors: readonly HexColor[]) =>
    colors.length > 0 ? (
      <Swatches label={label}>
        {colors.map((c) => (
          <SwatchButton
            key={c}
            color={c}
            name={colorName(c)}
            pressed={now === c}
            onPressedChange={() => onPick(c)}
          />
        ))}
      </Swatches>
    ) : null;
  return (
    <PopoverContent
      side="top"
      align="center"
      sideOffset={14}
      className="sq-board-colors"
      finalFocus={p.finalFocus}
    >
      {ink ? (
        <Swatches label="Ink">
          <SwatchButton
            color="var(--sq-text-primary)"
            name="Black, or white in the dark"
            pressed={ink.now === "plain"}
            onPressedChange={() => ink.onPick("plain")}
          />
          <SwatchButton
            color="var(--sq-text-secondary)"
            name="Gray"
            pressed={ink.now === "gray"}
            onPressedChange={() => ink.onPick("gray")}
          />
        </Swatches>
      ) : null}
      {swatches("On this board", choices.onBoard)}
      {swatches("In its pictures", choices.ofPictures)}
      {swatches("Colors", choices.first)}
      <HexField value={now} onPick={onPick} />
    </PopoverContent>
  );
}

/** A row or two of swatches: one Tab stop, in which the arrow keys go from one to the next. */
function Swatches({ label, children }: { label: string; children: ReactNode }): ReactElement {
  const id = useId();
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const at = all.indexOf(e.target as HTMLElement);
    const by = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -COLOR_COLUMNS,
      ArrowDown: COLOR_COLUMNS,
      Home: -at,
      End: all.length - 1 - at,
    }[e.key];
    if (at < 0 || by === undefined) return;
    e.preventDefault();
    all[at + by]?.focus();
  };
  return (
    <section className="sq-board-swatches" aria-labelledby={id}>
      <h3 id={id} className="sq-popover-title">
        {label}
      </h3>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the swatches in it are the controls. */}
      <div className="sq-board-swatch-rows" onKeyDown={onKeyDown}>
        {children}
      </div>
    </section>
  );
}

function HexField(p: { value: string | undefined; onPick(color: HexColor): void }): ReactElement {
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);
  const color = typedHex(typed);
  const id = useId();
  return (
    <form
      className="sq-board-hex"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (color) p.onPick(color);
        setWrong(!color && typed !== "");
      }}
    >
      <span
        className="sq-board-dot"
        role="img"
        aria-label={color ? colorWords(color) : "No color yet"}
        data-none={!color || undefined}
        style={color ? { background: color } : undefined}
      />
      <input
        className="sq-shell-input"
        aria-label="Color, as six digits"
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? id : undefined}
        placeholder={(p.value ?? "#1b3c6e").slice(1).toUpperCase()}
        value={typed}
        maxLength={16}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          setTyped(e.target.value);
          setWrong(false);
        }}
      />
      {wrong ? (
        <p id={id} role="alert" className="sq-board-hex-wrong">
          Six digits from 0 to 9 and A to F
        </p>
      ) : null}
    </form>
  );
}
