// The nav, footer and frame every content page shares (round 7, handoff sections 1 to 4).
import type { ReactElement, ReactNode } from "react";
import { CHROME_STORE_URL, MAKER } from "../site.config.ts";
import { MenuGlyph, Wordmark } from "./icons.tsx";

/** Nav links. `wide` ones show from 1200 px; the rest from 1024; below that, the menu holds all. */
const LINKS = [
  { href: "/#features", label: "Features", wide: false },
  { href: "/agents", label: "Agents", wide: true },
  { href: "/privacy", label: "Privacy", wide: false },
] as const;

/** Where "Add to Chrome" and every "Chrome extension" link lead: the store, once it is listed. */
export const CHROME_EXTENSION_HREF = CHROME_STORE_URL ?? "/download#chrome";

function Header(): ReactElement {
  return (
    <header className="site-header">
      <div className="bar">
        <a className="logo" href="/" aria-label="Squurl">
          <Wordmark height={22} />
        </a>
        <nav className="nav" aria-label="Site">
          {LINKS.map((l) => (
            <a key={l.label} className={l.wide ? "nav-link nav-wide" : "nav-link"} href={l.href}>
              {l.label}
            </a>
          ))}
          <a className="nav-download" href="/download">
            Download
          </a>
        </nav>
        {/* Below 1024: a disclosure, so the menu works without script. STAND-IN: the open menu's
            look is not drawn; it is a plain panel on the tokens. */}
        <details className="menu">
          <summary className="menu-button" aria-label="Menu">
            <MenuGlyph />
          </summary>
          <nav className="menu-panel" aria-label="Menu">
            {LINKS.map((l) => (
              <a key={l.label} className="menu-link" href={l.href}>
                {l.label}
              </a>
            ))}
            <a className="menu-link" href="/download">
              Download
            </a>
          </nav>
        </details>
      </div>
    </header>
  );
}

function Footer(): ReactElement {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <p className="footer-id">
          <a className="footer-logo" href="/" aria-label="Squurl">
            <Wordmark height={17} />
          </a>
          <span className="small">A free Mac app for design references.</span>
        </p>
        <nav className="footer-nav" aria-label="Footer">
          <a href="/download">Download</a>
          <a href="/changes">What’s New</a>
          <a href="/guides">Guides</a>
          <a href={CHROME_EXTENSION_HREF}>Chrome extension</a>
          <a href="/iphone">iPhone</a>
          <a href="/agents">Agents</a>
          <a href="/privacy">Privacy</a>
          {/* ◆ STAND-IN credit: MAKER in site.config.ts, for the owner to confirm. It stays for
              the owner’s launch checklist (LC1). */}
          <span>Made by {MAKER}</span>
        </nav>
      </div>
    </footer>
  );
}

export function Layout({ children }: { children: ReactNode }): ReactElement {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main">{children}</main>
      <Footer />
    </>
  );
}
