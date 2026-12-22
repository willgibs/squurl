// The bar, the footer and the frame every content page shares (docs/design/site.md §1 and §4).
import type { ReactElement, ReactNode } from "react";
import { readRelease } from "../build/release.ts";
import { CHROME_STORE_URL } from "../site.config.ts";
import { Wordmark } from "./icons.tsx";

/** Where "Add to Chrome" leads: the store, once the extension is listed there. */
export const CHROME_EXTENSION_HREF = CHROME_STORE_URL ?? "/download#chrome";

/** Whether there is anything to download. Until there is, no page has a button that offers it. */
export const released = (): boolean => readRelease() !== null;

/** The name and the ways on: in the page's own bar, and in the small one that follows. */
export function Ways({ home, label }: { home: string; label: string }): ReactElement {
  return (
    <>
      <a className="name" href={home} aria-label="Squurl">
        <Wordmark height={19} />
      </a>
      <nav className="ways" aria-label={label}>
        <a href={home === "/" ? "/#find" : "#find"}>Features</a>
        <a href="/guides">Guides</a>
        <a className={released() ? "ink small-ink for-mac" : "for-mac"} href="/download">
          Download
        </a>
      </nav>
    </>
  );
}

export function Layout({
  children,
  home = "/",
  note,
}: {
  children: ReactNode;
  /** Where the name leads: on the home page to its top. */
  home?: string;
  /** What the foot of this page says beside its links. */
  note?: string;
}): ReactElement {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="bar" id="top">
        <Ways home={home} label="Site" />
      </header>
      <main id="main">{children}</main>
      <footer className="foot">
        <a className="name" href={home} aria-label="Squurl, to the top">
          <Wordmark height={16} />
        </a>
        <nav className="ways" aria-label="Footer">
          <a href="/download">Download</a>
          <a href="/changes">What’s New</a>
          <a href="/guides">Guides</a>
          <a href="/agents">Agents</a>
          <a href="/privacy">Privacy</a>
        </nav>
        {note ? <p>{note}</p> : null}
      </footer>
    </>
  );
}
