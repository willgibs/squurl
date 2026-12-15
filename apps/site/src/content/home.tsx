// The home page, round 7's layout as approved (docs/design/handoff/site.md). Every word is design
// round 19's (R19-1, 8 December): the five chapters as built, their words and fragments saying what
// 1.0 is.
import type { ReactElement, ReactNode } from "react";
import { CHROME_EXTENSION_HREF, Layout } from "./chrome.tsx";
import {
  AgentsFragment,
  ArtCard,
  CollectFragment,
  FindFragment,
  OrganizeFragment,
  PrivacyFragment,
} from "./fragments.tsx";
import { AppIcon, DownloadGlyph } from "./icons.tsx";
import { PHONE_CARDS } from "./samples.ts";

export const HEADLINE = "Keep every design reference in one place, on your Mac.";

/** The home's button leads to the download page; the download page's to the disk image. */
export function DownloadButton({ href = "/download" }: { href?: string }): ReactElement {
  return (
    <a className="button-primary" href={href}>
      <DownloadGlyph />
      Download for Mac
    </a>
  );
}

/** Not a Mac (a phone, or a touch screen at any width): the page offers to travel to one. */
export function SendButton(): ReactElement {
  return (
    <button className="button-primary send" type="button" data-share>
      Send This Page to Your Mac
    </button>
  );
}

function Hero(): ReactElement {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-text">
        <h1 id="hero-title" className="hero-title">
          {HEADLINE}
        </h1>
        <p className="hero-lede">
          Save images, videos and links. Find them again by word, color or likeness.
          <span className="not-phone"> Free, private, and all on your Mac.</span>
        </p>
        <div className="hero-actions">
          <span className="for-mac">
            <DownloadButton />
          </span>
          <span className="for-touch">
            <SendButton />
          </span>
          <p className="small">
            Free · Requires macOS 26 ·{" "}
            <a className="small-link" href={CHROME_EXTENSION_HREF}>
              Chrome extension
            </a>
          </p>
        </div>
      </div>
      <div className="stage" data-stage>
        <div className="frame">
          {/* The window: a still of the app's first frame (site.css draws it from
              /still/*.webp), then the live app (src/demo.html), framed by the shell on a wide
              screen with a fine pointer. The aspect is fixed here, so the swap cannot move
              anything. */}
          <div className="window" data-demo="/demo">
            <span
              className="poster"
              role="img"
              aria-label="Squurl with a sample library of saved images"
            />
          </div>
        </div>
        <p className="live-hint" id="live-hint">
          <span className="live-dot" aria-hidden="true" />
          <span>
            <strong>This is the app itself.</strong> Click into it, then scroll, click a card, open
            one. The pictures are public-domain works from three museums.
          </span>
        </p>
      </div>
      <div className="phone-still" role="img" aria-label="Saved images in a Squurl library">
        {PHONE_CARDS.map((column, i) => (
          <div key={column[0]?.id} className={i === 0 ? "phone-col" : "phone-col raised"}>
            {column.map((art) => (
              <div key={art.id} className="card">
                <ArtCard art={art} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="phone-send">
        <SendButton />
        <p className="small">
          Squurl runs on the Mac. Share this page to it, or come back on your Mac.
        </p>
      </div>
    </section>
  );
}

function Chapter(props: {
  id: string;
  eyebrow: string;
  title: string;
  text: string;
  children: ReactNode;
}): ReactElement {
  const { id, eyebrow, title, text, children } = props;
  return (
    <section id={id} className="chapter" aria-labelledby={`${id}-title`}>
      <div className="chapter-head">
        <div className="chapter-pin">
          <p className="eyebrow">{eyebrow}</p>
          <h2 id={`${id}-title`} className="chapter-title">
            {title}
          </h2>
        </div>
      </div>
      <div className="chapter-body">
        <p className="chapter-text">{text}</p>
        {children}
      </div>
    </section>
  );
}

function Close(): ReactElement {
  return (
    <section id="get" className="close" aria-labelledby="get-title">
      <div className="close-inner">
        <AppIcon size={96} />
        <h2 id="get-title" className="chapter-title">
          Get Squurl
        </h2>
        <p className="close-lede">
          Free, for Mac. Add the Chrome extension to save from the web in one click.
        </p>
        <div className="close-actions">
          <DownloadButton />
          <a className="button-secondary" href={CHROME_EXTENSION_HREF}>
            Add to Chrome
          </a>
        </div>
        <p className="small">Requires macOS 26</p>
      </div>
    </section>
  );
}

export function Home(): ReactElement {
  return (
    <Layout>
      <Hero />
      <div id="features" className="chapters">
        <Chapter
          id="collect"
          eyebrow="Collect"
          title="Save it the moment you see it"
          text="Drop files on the window or the Dock icon, paste with ⌘V, or right-click an image, a link or a page in Chrome. Squurl can watch a folder, like the one your screenshots go to, and a shortcut saves from your iPhone. What you save while Squurl is closed arrives when you open it."
        >
          <CollectFragment />
        </Chapter>
        <Chapter
          id="organize"
          eyebrow="Organize"
          title="Sort it when you are ready"
          text="Collections keep things in order, and one can sit inside another. Tags cross the lines between them. The Inbox holds what you have not sorted yet, and Hidden and Trash keep things out of the way, with Undo."
        >
          <OrganizeFragment />
        </Chapter>
        <Chapter
          id="find"
          eyebrow="Find"
          title="Find it by what it looks like"
          text="Search by words, including the words inside pictures. Search by color. Start from any item and ask for more like it. Narrow a search by kind, tag, collection or when it was added. All of it is worked out on your Mac."
        >
          <FindFragment />
        </Chapter>
        <Chapter
          id="agents"
          eyebrow="Agents"
          title="Let your AI agent help, on your terms"
          text="MCP is built in, so the agent you already use can search your library, add to it and organize it. It only happens if you say so."
        >
          <AgentsFragment />
        </Chapter>
        <Chapter
          id="privacy"
          eyebrow="Privacy"
          title="Your library stays on your Mac"
          // WAITING: UP1 (the update check, and the setting that turns it off).
          text="There is nothing to sign up for and nothing to pay. Your library, its search and its color index live on your Mac. On its own, Squurl only checks for an update once a day, and you can turn that off."
        >
          <PrivacyFragment />
        </Chapter>
      </div>
      <Close />
    </Layout>
  );
}
