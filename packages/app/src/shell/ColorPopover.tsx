// The color popover (round 14, R14-1 A; recipes §8), under the search capsule in the place the
// picker of dates takes: the library's own colors (`library.colors`, asked each time it opens),
// the colors used lately, and the Mac's own sampler. No closeness control: how near is fixed.
// The Color chip's color wears the accepted ring (72% inside its Ember ring) wherever it shows.
import type { RGB24 } from "@squurl/api/types";
import { Button, Icon, Tooltip } from "@squurl/ui";
import { Pipette } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { paletteValue } from "./paletteValue.ts";

export interface ColorPopoverProps {
  /** The Color chip's color, or null when none is on. */
  current: RGB24 | null;
  recent: readonly RGB24[];
  /** The library's colors, heaviest first; absent or refused leaves its part out. */
  load?: (() => Promise<readonly RGB24[]>) | undefined;
  /** The Mac's sampler: the color picked, or null on a cancel. Absent: no button. */
  sample?: (() => Promise<RGB24 | null>) | undefined;
  onChoose(color: RGB24): void;
  /** Escape. */
  onBack(): void;
  /** The focus left it (a click outside, Tab out): where it went. */
  onLeave(to: Element | null): void;
}

// A held Return or Space acts once, as on every built button.
const heldKey = (e: KeyboardEvent) => {
  if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
};

function Swatch(p: { color: RGB24; on: boolean; onChoose(color: RGB24): void }): ReactElement {
  const value = paletteValue(p.color);
  return (
    <Tooltip content={value}>
      <button
        type="button"
        className="sq-unbutton sq-swatch-button"
        aria-label={value}
        aria-pressed={p.on}
        onKeyDown={heldKey}
        // The second click of a double click lands on whatever is under it once this closes.
        onClick={(e) => e.detail <= 1 && p.onChoose(p.color)}
      >
        <span style={{ background: value }} />
      </button>
    </Tooltip>
  );
}

export function ColorPopover(p: ColorPopoverProps): ReactElement {
  const [library, setLibrary] = useState<readonly RGB24[] | "loading" | "refused">(
    p.load ? "loading" : "refused",
  );
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const sampling = useRef(false);
  const load = useRef(p.load);
  useEffect(() => {
    let live = true;
    load.current?.().then(
      (colors) => live && setLibrary(colors),
      () => live && setLibrary("refused"),
    );
    return () => {
      live = false;
    };
  }, []);
  // It takes the focus on opening, so Tab walks its swatches and Escape reaches it.
  useLayoutEffect(() => root.current?.focus(), []);

  // A color can be in both rows: the row's name is what tells the two apart by ear.
  const swatches = (colors: readonly RGB24[], heading: string) => (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset takes its name from a legend only.
    <div role="group" aria-labelledby={heading} className="sq-shell-colors-row">
      {colors.map((c) => (
        <Swatch key={c} color={c} on={c === p.current} onChoose={p.onChoose} />
      ))}
    </div>
  );
  const sample = p.sample;
  return (
    <div
      ref={root}
      role="dialog"
      aria-label="Color"
      tabIndex={-1}
      className="sq-glass sq-shell-suggest sq-shell-colors"
      data-material="overlay"
      // A pointer leaves the focus where it was.
      onPointerDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        p.onBack();
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as Element | null;
        if (e.currentTarget.contains(to)) return;
        // The sampler, or another app in front, takes the window's focus: that is not leaving.
        if (sampling.current || (to === null && !document.hasFocus())) return;
        p.onLeave(to);
      }}
    >
      {library === "refused" ? null : (
        <>
          <h3 id={`${id}-library`} className="sq-shell-colors-head">
            Colors in your library
          </h3>
          {library === "loading" ? (
            <div className="sq-shell-colors-row" data-settling="" />
          ) : library.length === 0 ? (
            <p className="sq-shell-text-muted">No colors read yet.</p>
          ) : (
            swatches(library, `${id}-library`)
          )}
        </>
      )}
      {p.recent.length > 0 ? (
        <>
          <h3 id={`${id}-recent`} className="sq-shell-colors-head">
            Recent
          </h3>
          {swatches(p.recent, `${id}-recent`)}
        </>
      ) : null}
      {sample ? (
        <Button
          size="sm"
          className="sq-shell-colors-pick"
          icon={<Icon icon={Pipette} size={14} />}
          onKeyDown={heldKey}
          onClick={(e) => {
            if (e.detail > 1 || sampling.current) return;
            sampling.current = true;
            void sample()
              .then((color) => {
                sampling.current = false;
                // A cancel leaves the popover as it was.
                if (color !== null) p.onChoose(color);
              })
              .catch(() => {
                sampling.current = false;
              });
          }}
        >
          Pick a Color on Screen…
        </Button>
      ) : null}
    </div>
  );
}
