// The still that stands in for the live window: first paint, JavaScript off, and phones.
//
// STAND-IN: a plain outline of the window (rail, toolbar, a masonry of blank cards) drawn as
// inline SVG, coloured by the tokens through site.css, so it costs no request and follows the
// scheme. The real still (a picture of the app with its sample library) is the design lane's
// and the owner's call.
import type { ReactElement } from "react";

export const STILL_WIDTH = 1280;
export const STILL_HEIGHT = 800;

const COLUMNS = 5;
const LEFT = 220;
const GUTTER = 16;
const TOP = 72;

/** Deterministic card heights, so every build draws the same still. */
function cards(): { x: number; y: number; w: number; h: number }[] {
  const width = (STILL_WIDTH - LEFT - GUTTER - GUTTER * (COLUMNS - 1)) / COLUMNS;
  const ratios = [0.62, 1.5, 0.75, 1, 0.33, 1.25, 0.62, 2.1, 0.8, 1];
  const tops = Array.from({ length: COLUMNS }, () => TOP);
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let i = 0; out.length < 40; i++) {
    const col = tops.indexOf(Math.min(...tops));
    const h = Math.round(width * (ratios[i % ratios.length] ?? 1));
    const y = tops[col] ?? TOP;
    if (y > STILL_HEIGHT) break;
    out.push({ x: LEFT + col * (width + GUTTER), y, w: width, h });
    tops[col] = y + h + GUTTER;
  }
  return out;
}

export function Still(): ReactElement {
  return (
    <svg
      className="still"
      viewBox={`0 0 ${STILL_WIDTH} ${STILL_HEIGHT}`}
      role="img"
      aria-label="A still of the Squurl window: a sidebar and a grid of saved references"
    >
      <rect className="still-ground" width={STILL_WIDTH} height={STILL_HEIGHT} />
      {cards().map((c) => (
        <rect
          key={`${c.x}-${c.y}`}
          className="still-card"
          x={c.x}
          y={c.y}
          width={c.w}
          height={c.h}
          rx={10}
        />
      ))}
      <rect className="still-rail" x={8} y={8} width={196} height={STILL_HEIGHT - 16} rx={16} />
      <rect className="still-bar" x={LEFT + 300} y={12} width={420} height={40} rx={20} />
    </svg>
  );
}
