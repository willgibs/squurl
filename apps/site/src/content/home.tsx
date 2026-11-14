// The home page, round 7 as approved (docs/design/handoff/site.md). Strings are the handoff's,
// verbatim; the ones it marks as invented carry ◆ STAND-IN here too.
import type { ReactElement, ReactNode } from "react";
import { Layout } from "./chrome.tsx";
import {
  AgentsFragment,
  ArtCard,
  CollectFragment,
  FindFragment,
  OrganiseFragment,
  PHONE_ART,
  PrivacyFragment,
} from "./fragments.tsx";
import { AppIcon, DownloadGlyph } from "./icons.tsx";

export const HEADLINE = "Keep every design reference in one place, on your Mac.";

function DownloadButton(): ReactElement {
  // The download is not out: the button leads to the page that says so.
  return (
    <a className="button-primary" href="/download">
      <DownloadGlyph />
      Download for Mac
    </a>
  );
}

/** Not a Mac (a phone, or a touch screen at any width): the page offers to travel to one. */
function SendButton(): ReactElement {
  return (
    <button className="button-primary send" type="button" data-share>
      {/* ◆ STAND-IN wording (handoff 7.11). */}
      Send this page to your Mac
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
          Save images, links and posts. Find them again by word, colour or likeness.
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
            <a className="small-link" href="#get">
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
            <strong>This is the app itself.</strong>{" "}
            {/* ◆ STAND-IN wording (handoff 7.3), changed so it promises nothing before the
                click that hands the window over. */}
            Click into it, then scroll, click a card, open one.
          </span>
        </p>
      </div>
      <div className="phone-still" role="img" aria-label="Saved images in a Squurl library">
        {PHONE_ART.map((column, i) => (
          <div key={column[0]?.bg} className={i === 0 ? "phone-col" : "phone-col raised"}>
            {column.map((art) => (
              <div key={art.bg} className="card">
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
          {/* ◆ STAND-IN wording; STAND-IN destination until the extension is listed. */}
          <a className="button-secondary" href="/download">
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
      {/* ◆ STAND-IN: the five chapter headlines are the handoff's invented ones (7.4 to 7.8). */}
      <div id="features" className="chapters">
        <Chapter
          id="collect"
          eyebrow="Collect"
          title="Save it the moment you see it"
          text="Drop files onto the window, paste with ⌘V, right-click any image in Chrome, or share from your iPhone. Saves made while Squurl is closed arrive in the Inbox next time you open it."
        >
          <CollectFragment />
        </Chapter>
        <Chapter
          id="organise"
          eyebrow="Organise"
          title="Order when you want it, room to think when you don’t"
          text="Collections keep things in order. Boards are an infinite canvas for moodboards. Tags cross the lines between them, and the Inbox holds what you haven’t sorted yet."
        >
          <OrganiseFragment />
        </Chapter>
        <Chapter
          id="find"
          eyebrow="Find"
          title="Find it by what it looks like"
          text="Search by text, including the words inside images. Search by colour. Search by likeness, starting from any save. All of it is worked out on your Mac."
        >
          <FindFragment />
        </Chapter>
        <Chapter
          id="agents"
          eyebrow="Agents"
          title="Your AI agent can help, on your terms"
          text="MCP is built in, so the agent you already use can search and organise your library. It only happens if you say so."
        >
          <AgentsFragment />
        </Chapter>
        <Chapter
          id="privacy"
          eyebrow="Privacy"
          title="Your library stays yours"
          text="There is nothing to sign up for and nothing to pay. Your library, its search and its colour index live on your Mac, and nothing is sent anywhere."
        >
          <PrivacyFragment />
        </Chapter>
      </div>
      <Close />
    </Layout>
  );
}
