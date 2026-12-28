// /download, design round 19 (R19-2, option C): the button with its facts, round 18's three
// first-open steps under it, "Prefer Terminal?" once the install script exists, and "Save from
// Chrome". Before the first release (release/release.json is null) the button and its facts give
// way to one sentence. Every word is the round's.
import type { ReactElement } from "react";
import { formatSize, type Release } from "../build/release.ts";
import { CHROME_STORE_URL } from "../site.config.ts";
import { Layout } from "./chrome.tsx";
import { FirstOpenSteps } from "./first-open.tsx";
import { DownloadButton, NEEDS, SendButton } from "./home.tsx";

/** The saved picture of the steps, made by scripts/stills.ts. */
export const STEPS_PICTURE = "/first-open/opening-squurl-the-first-time.png";
export const INSTALL_LINE = "curl -fsSL https://squurl.com/install.sh | sh";

function Get({ release }: { release: Release | null }): ReactElement {
  if (!release) {
    return <p className="doc-p">Squurl is not out yet, so there is nothing to download.</p>;
  }
  return (
    <div className="doc-row">
      <DownloadButton href={release.url} />
      <SendButton />
      <p className="small">
        Squurl {release.version} · {formatSize(release.size)} disk image ·{" "}
        <a className="doc-link" href="/changes">
          What’s New
        </a>
      </p>
    </div>
  );
}

function Terminal(): ReactElement {
  return (
    <section className="doc-block" aria-labelledby="terminal">
      <h2 id="terminal" className="doc-h2">
        Prefer Terminal?
      </h2>
      <p className="doc-p">
        One line downloads Squurl, checks it against the signature published here and puts it in
        Applications.{" "}
        {/* WAITING: UP0, RE1 (round 19, R19-2, mine (3)): true only once they show it is. */}
        Squurl then opens without the steps above.
      </p>
      <div className="code-line">
        <code>{INSTALL_LINE}</code>
        <button className="code-copy" type="button" data-copy={INSTALL_LINE}>
          Copy
        </button>
      </div>
      <p className="doc-note">
        <a className="doc-link" href="/install.sh">
          Read the script first
        </a>{" "}
        · it changes nothing outside Applications.
      </p>
    </section>
  );
}

export function Download({ release }: { release: Release | null }): ReactElement {
  return (
    <Layout>
      <article className="doc doc-download">
        <div className="doc-head doc-head-download">
          <h1 className="doc-h1">Download Squurl</h1>
          <p className="doc-lede">{NEEDS} Your library stays on your Mac.</p>
          <Get release={release} />
        </div>
        <section className="doc-block" aria-labelledby="first-open">
          <h2 id="first-open" className="doc-h2 doc-big">
            Opening Squurl the first time
          </h2>
          <p className="doc-p">
            Drag Squurl to Applications first. Because Squurl is free and is not registered with
            Apple, macOS stops it the first time you open it. Allowing it takes three steps, once.
          </p>
          <FirstOpenSteps />
          <p className="doc-note">
            If Open Anyway is not there, open Squurl from Applications again, then go back to step
            2.{" "}
            <a className="doc-link doc-link-own-line" href={STEPS_PICTURE} download>
              Save these steps as a picture
            </a>
          </p>
          <p className="doc-fine">
            The pictures are simplified; the words in macOS’s windows are the system’s own.
          </p>
        </section>
        {release?.installScript ? <Terminal /> : null}
        <section className="doc-block" id="chrome" aria-labelledby="chrome-title">
          <h2 id="chrome-title" className="doc-h2">
            Save from Chrome
          </h2>
          <p className="doc-p">
            Right-click an image, a video, a link or a page and choose Save to Squurl. The
            extension’s small panel saves the page you are on, with a picture of what the tab shows,
            or that picture alone. What you save goes to Squurl on this Mac and nowhere else.
          </p>
          <p className="doc-p">
            Choose Pictures shows the page’s pictures and videos, largest first. Press the ones you
            want, or save them all.
          </p>
          <p className="doc-p">
            After a save the panel says where it went, lets it go elsewhere, and asks what caught
            your eye. Your answer is kept as the item’s note. If the page names who made it, that is
            kept too.
          </p>
          <picture>
            <source media="(prefers-color-scheme: dark)" srcSet="/still/wall-dark.webp" />
            <img
              className="doc-still"
              src="/still/wall-light.webp"
              alt="The extension’s panel with the pictures of a page, three of them chosen, and a button that says Save 3"
              width={640}
              height={534}
              loading="lazy"
              decoding="async"
            />
          </picture>
          {CHROME_STORE_URL ? (
            <div className="doc-row">
              <a className="plain" href={CHROME_STORE_URL}>
                Add to Chrome
              </a>
              <p className="small">Free · needs Squurl on this Mac</p>
            </div>
          ) : null}
        </section>
      </article>
    </Layout>
  );
}
