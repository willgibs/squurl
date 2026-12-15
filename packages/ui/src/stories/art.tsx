/**
 * Story-only artwork: flat SVG "posters" drawn in code, so there are no sample image files to
 * license. `pale` and `dark` sets put glass over its two hard cases; each set includes a solid
 * white or solid black tile, the worst case for contrast.
 */
import type { CSSProperties, ReactElement, ReactNode } from "react";

export type Tone = "pale" | "dark" | "mixed";

interface Poster {
  bg: string;
  a: string;
  b: string;
  c: string;
  h: number;
  kind: number;
}

const pale: Poster[] = [
  { bg: "#ffffff", a: "#f2f2f2", b: "#e8e4dc", c: "#d9d4ca", h: 280, kind: 3 },
  { bg: "#f4efe6", a: "#e4422b", b: "#141414", c: "#f2c230", h: 320, kind: 0 },
  { bg: "#dce3ea", a: "#ffffff", b: "#9fb3c8", c: "#23395b", h: 220, kind: 1 },
  { bg: "#fbf6ec", a: "#f29bb8", b: "#d9a441", c: "#2f6f6a", h: 300, kind: 2 },
  { bg: "#eef3e6", a: "#cfe3d3", b: "#c8a57a", c: "#1f5c3f", h: 240, kind: 0 },
  { bg: "#ffffff", a: "#ffd400", b: "#111111", c: "#ede7da", h: 260, kind: 1 },
  { bg: "#f3d7c4", a: "#fff7ef", b: "#b4552d", c: "#e9dfd0", h: 290, kind: 2 },
  { bg: "#e9eef4", a: "#ffffff", b: "#c8f169", c: "#0d0f14", h: 230, kind: 3 },
];

const dark: Poster[] = [
  { bg: "#000000", a: "#0a0a0a", b: "#141414", c: "#1c1c1c", h: 280, kind: 3 },
  { bg: "#121212", a: "#e4422b", b: "#f4efe6", c: "#2440c8", h: 320, kind: 0 },
  { bg: "#0d0f14", a: "#c8f169", b: "#23395b", c: "#dce3ea", h: 220, kind: 1 },
  { bg: "#1e2a4a", a: "#0b1020", b: "#d9a441", c: "#f29bb8", h: 300, kind: 2 },
  { bg: "#1f1a17", a: "#6e4630", b: "#b4552d", c: "#e9dfd0", h: 240, kind: 0 },
  { bg: "#111111", a: "#ffd400", b: "#2b2b2b", c: "#beb9b0", h: 260, kind: 1 },
  { bg: "#1f5c3f", a: "#0f2e20", b: "#cfe3d3", c: "#c8a57a", h: 290, kind: 2 },
  { bg: "#000000", a: "#1a1a1a", b: "#2c2c2e", c: "#f2f2f3", h: 230, kind: 3 },
];

export function posters(tone: Tone): Poster[] {
  if (tone === "pale") return pale;
  if (tone === "dark") return dark;
  return pale.flatMap((p, i) => [p, dark[i] as Poster]);
}

/** The i-th poster of a set (wraps). */
export function poster(tone: Tone, i: number): Poster {
  const set = posters(tone);
  return set[i % set.length] ?? (pale[0] as Poster);
}

export function PosterArt({ poster, label }: { poster: Poster; label?: string }): ReactElement {
  const { bg, a, b, c, kind } = poster;
  return (
    <svg
      viewBox="0 0 224 280"
      preserveAspectRatio="xMidYMid slice"
      style={{ display: "block", width: "100%", height: "100%" }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <rect width="224" height="280" fill={bg} />
      {kind === 0 ? (
        <>
          <circle cx="150" cy="110" r="62" fill={a} />
          <circle cx="66" cy="176" r="26" fill={b} />
          <rect x="16" y="236" width="150" height="10" fill={c} />
          <rect x="16" y="252" width="96" height="6" fill={b} />
        </>
      ) : kind === 1 ? (
        <>
          <rect x="24" y="24" width="176" height="150" rx="6" fill={a} />
          <rect x="24" y="190" width="120" height="14" fill={b} />
          <rect x="24" y="212" width="176" height="6" fill={c} />
          <rect x="24" y="224" width="140" height="6" fill={c} />
        </>
      ) : kind === 2 ? (
        <>
          <path d="M0 200 L112 40 L224 200 Z" fill={a} />
          <rect x="0" y="200" width="224" height="80" fill={b} />
          <circle cx="170" cy="60" r="18" fill={c} />
        </>
      ) : (
        <>
          <rect x="0" y="0" width="224" height="140" fill={a} />
          <rect x="16" y="160" width="192" height="1" fill={b} />
          <rect x="16" y="176" width="110" height="8" fill={c} />
        </>
      )}
    </svg>
  );
}

/** A masonry-like grid of posters that fills its container (and can scroll under the chrome). */
export function ArtGrid({
  tone,
  columns = 4,
  repeat = 1,
  gap = 16,
  style,
}: {
  tone: Tone;
  columns?: number;
  repeat?: number;
  gap?: number;
  style?: CSSProperties;
}): ReactElement {
  const items = Array.from({ length: repeat }, () => posters(tone)).flat();
  const cols = Array.from({ length: columns }, (_, n) => ({
    id: `col-${n}`,
    n,
    items: [] as Poster[],
  }));
  items.forEach((p, i) => {
    cols[i % columns]?.items.push(p);
  });
  return (
    <div style={{ display: "flex", gap, alignItems: "flex-start", ...style }}>
      {cols.map(({ id, n: ci, items: col }) => (
        <div
          key={id}
          style={{ display: "flex", flexDirection: "column", gap, flex: "1 1 0", minWidth: 0 }}
        >
          {col.map((p, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed fixtures.
              key={i}
              style={{
                height: p.h * (ci % 2 ? 0.8 : 0.9),
                borderRadius: 10,
                overflow: "hidden",
                boxShadow: "var(--sq-card-shadow)",
                // Offset the first row so glass sits over tile edges, not just one tile.
                marginTop: i === 0 && ci % 2 ? -60 : 0,
              }}
            >
              <PosterArt poster={p} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Three bands of fully saturated red, blue and yellow, the hardest ground for an overlay that has
 * to read as solid: each one shows through as no more than a faint tint.
 */
export function Fields({ style }: { style?: CSSProperties }): ReactElement {
  return (
    <div aria-hidden="true" style={{ display: "flex", ...style }}>
      {["#ff0000", "#0000ff", "#ffff00"].map((c) => (
        <div key={c} style={{ flex: 1, background: c }} />
      ))}
    </div>
  );
}

/**
 * A full-frame stage: artwork behind, the subject centred on top. `tone` decides what the glass
 * sits over; `fields` puts the three saturated bands there instead.
 */
export function Stage({
  tone,
  children,
  align = "center",
  fields = false,
}: {
  tone: Tone;
  children: ReactNode;
  align?: "center" | "start";
  fields?: boolean | undefined;
}): ReactElement {
  return (
    <div
      style={{
        position: "relative",
        height: "100vh",
        overflow: "hidden",
        background: "var(--sq-ground)",
      }}
    >
      {fields ? (
        <Fields style={{ position: "absolute", inset: 0 }} />
      ) : (
        <ArtGrid tone={tone} columns={3} style={{ position: "absolute", inset: "-40px 8px 0" }} />
      )}
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: align === "center" ? "center" : "flex-start",
          gap: 16,
          padding: 16,
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** A plain panel for primitives that live on the ground, not over content. */
export function Panel({
  children,
  gap = 12,
  column = false,
}: {
  children: ReactNode;
  gap?: number;
  column?: boolean;
}): ReactElement {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: column ? "column" : "row",
        flexWrap: "wrap",
        alignItems: column ? "flex-start" : "center",
        gap,
      }}
    >
      {children}
    </div>
  );
}

/** The 16 px pixel acorn from the boards, idle (grey). Story-only stand-in for the agent button. */
export function Acorn(): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ shapeRendering: "crispEdges", display: "block" }}
    >
      <path
        fill="var(--sq-agent-idle-nut)"
        d="M8 0h2v1h-2zM7 1h2v1h-2zM2 6h12v1h-12zM2 7h2v1h-2zM5 7h9v1h-9zM2 8h2v1h-2zM5 8h9v1h-9zM2 9h2v1h-2zM5 9h9v1h-9zM3 10h10v1h-10zM3 11h10v1h-10zM4 12h8v1h-8zM5 13h6v1h-6zM6 14h4v1h-4zM7 15h2v1h-2z"
      />
      <path
        fill="var(--sq-agent-idle-cap)"
        d="M4 2h8v1h-8zM2 3h12v1h-12zM1 4h14v1h-14zM1 5h14v1h-14z"
      />
    </svg>
  );
}
