// The glyphs the page draws, from the round 7 boards (our own brand art). Colour and size come from
// attributes and site.css only: the pages' CSP forbids style attributes.
import type { ReactElement } from "react";
import appIcon from "../../../../brand/icon/app-icon.svg?raw";

const ACORN_CAP = "M4 2h8v1h-8zM2 3h12v1h-12zM1 4h14v1h-14zM1 5h14v1h-14z";
const ACORN_BODY =
  "M8 0h2v1h-2zM7 1h2v1h-2zM2 6h12v1h-12zM2 7h2v1h-2zM5 7h9v1h-9zM2 8h2v1h-2zM5 8h9v1h-9zM2 9h2v1h-2zM5 9h9v1h-9zM3 10h10v1h-10zM3 11h10v1h-10zM4 12h8v1h-8zM5 13h6v1h-6zM6 14h4v1h-4zM7 15h2v1h-2z";

/** The pixel acorn: the logo mark beside the name, and Squurl's item in a context menu. */
export function Acorn({ size }: { size: number }): ReactElement {
  return (
    <svg className="acorn" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path className="acorn-body" d={ACORN_BODY} />
      <path fill="#8E8E93" d={ACORN_CAP} />
    </svg>
  );
}

/** The app icon (drawn at 128). Decorative wherever it sits beside the name. */
export function AppIcon({ size }: { size: number }): ReactElement {
  // The file's own <title> is for the file; here the icon is decorative, so it is left out.
  const inner = appIcon.slice(appIcon.indexOf("</title>") + 8, appIcon.lastIndexOf("</svg>"));
  return (
    <svg
      className="app-icon"
      width={size}
      height={size}
      viewBox="0 0 128 128"
      aria-hidden="true"
      // Build-time only: our own SVG file, rendered to static markup.
      // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted build-time asset
      dangerouslySetInnerHTML={{ __html: inner }}
    />
  );
}

function Stroke({ size, children }: { size: number; children: ReactElement | ReactElement[] }) {
  return (
    <svg className="glyph" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {children}
    </svg>
  );
}

export const DownloadGlyph = () => (
  <Stroke size={18}>
    <path d="M8 2.5v8M5 7.5l3 3 3-3" />
    <path d="M3 13.5h10" />
  </Stroke>
);

export const MenuGlyph = () => (
  <Stroke size={18}>
    <path d="M2.5 5h11M2.5 11h11" />
  </Stroke>
);

export const SearchGlyph = () => (
  <Stroke size={16}>
    <circle cx="7" cy="7" r="4.25" />
    <path d="M10.25 10.25 13.5 13.5" />
  </Stroke>
);

export const DropGlyph = () => (
  <Stroke size={22}>
    <path d="M8 2.5v7M5 6.5l3 3 3-3" />
    <path d="M2.5 9.5v2a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-2" />
  </Stroke>
);
