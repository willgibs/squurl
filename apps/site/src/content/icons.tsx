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
  return <img className="app-icon" src={src} width={size} height={size} alt="" loading="lazy" />;
}

/** Lucide's "download", the app's own icon set. */
export const DownloadGlyph = () => (
  <svg
    className="glyph"
    width={16}
    height={16}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.25}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 15V3" />
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="m7 10 5 5 5-5" />
  </svg>
);

/** A Mac's pointer, where the page shows a hand at work. */
export const Pointer = ({ className }: { className: string }) => (
  <svg className={className} viewBox="0 0 26 32" aria-hidden="true">
    <path
      d="M2 2v23.2l5.6-5.3 3.6 8.6 4.3-1.8-3.5-8.4h8.1z"
      fill="#161616"
      stroke="#fff"
      strokeWidth={1.6}
      strokeLinejoin="round"
    />
  </svg>
);
