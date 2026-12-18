// The glyphs the page draws. Colour and size come from attributes and site.css only: the pages' CSP
// forbids style attributes.
import type { ReactElement } from "react";
import wordmark from "../../../../brand/kit/wordmark/squurl-wordmark.svg?raw";

/** The wordmark, never retyped (brand/kit/BRAND.md). The link that holds it carries the name. */
export function Wordmark({ height }: { height: number }): ReactElement {
  const box = /viewBox="([^"]+)"/.exec(wordmark)?.[1] ?? "";
  // The file's own <title> is for the file; here the drawing is decorative, so it is left out.
  const inner = wordmark.slice(wordmark.indexOf("</title>") + 8, wordmark.lastIndexOf("</svg>"));
  return (
    <svg
      className="wordmark"
      height={height}
      viewBox={box}
      aria-hidden="true"
      // Build-time only: our own SVG file, rendered to static markup.
      // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted build-time asset
      dangerouslySetInnerHTML={{ __html: inner }}
    />
  );
}

/** The app icon: in dots where it is large enough to show them, solid below 64 px, as the kit says.
 * Both files are copies `just icons` makes. Decorative wherever it sits beside the name. */
export function AppIcon({ size }: { size: number }): ReactElement {
  const src = size < 64 ? "/app-icon-solid.svg" : "/app-icon.svg";
  return <img className="app-icon" src={src} width={size} height={size} alt="" />;
}

function Stroke({
  size,
  className,
  children,
}: {
  size: number;
  className?: string;
  children: ReactElement | ReactElement[];
}) {
  return (
    <svg
      className={className ? `glyph ${className}` : "glyph"}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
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

/** A page, for the extension's "Save This Page". */
export const PageGlyph = () => (
  <Stroke size={14} className="glyph-fine">
    <path d="M3.5 1.5h6l3 3v10h-9z" />
  </Stroke>
);

/** A camera, for the extension's "Capture Visible Page". */
export const CameraGlyph = () => (
  <Stroke size={14} className="glyph-fine">
    <rect x="1.5" y="4" width="13" height="9.5" rx="2" />
    <circle cx="8" cy="8.7" r="2.4" />
  </Stroke>
);

/** A folder, for a folder Squurl watches. */
export const FolderGlyph = () => (
  <Stroke size={20} className="glyph-folder">
    <path d="M1.5 4a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" />
  </Stroke>
);
