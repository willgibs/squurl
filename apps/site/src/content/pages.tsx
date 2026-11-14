// Every content page of squurl.com, rendered to static HTML at build time (scripts/prerender.ts).
// Nothing here runs in the browser.
//
// STAND-IN: the layout is deliberately plain and the section text is short neutral stub copy.
// The page design and the final words are the design lane's and the owner's.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PageKey } from "../build/prerender.ts";
import { Still } from "./still.tsx";

const ORIGIN = "https://squurl.com";
const LINE = "Keep every design reference in one place, on your Mac.";

interface Page {
  title: string;
  description: string;
  /** The path the page is served at (dist/<key>.html). */
  path: string;
  index?: boolean;
  body: ReactElement;
}

function Header(): ReactElement {
  return (
    <header className="site-header">
      <a className="wordmark" href="/">
        squurl
      </a>
      <nav aria-label="Site">
        <a href="/agents">Agents</a>
        <a href="/iphone">iPhone</a>
        <a href="/privacy">Privacy</a>
        <a href="/download">Download</a>
      </nav>
    </header>
  );
}

function Footer(): ReactElement {
  return (
    <footer className="site-footer">
      <p>Squurl is free and runs on your Mac. No accounts, no tracking.</p>
      <nav aria-label="Footer">
        <a href="/privacy">Privacy</a>
        <a href="/agents">Agents</a>
        <a href="/iphone">iPhone</a>
        <a href="/download">Download</a>
      </nav>
    </footer>
  );
}

function Layout({ children }: { children: ReactNode }): ReactElement {
  return (
    <>
      <Header />
      <main>{children}</main>
      <Footer />
    </>
  );
}

/**
 * A body section: heading on the left, content (text or an interface fragment) on the right;
 * they stack on narrow screens (the owner's page structure).
 */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="feature" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      <div className="feature-content">{children}</div>
    </section>
  );
}

function Home(): ReactElement {
  return (
    <Layout>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-text">
          <h1 id="hero-title">{LINE}</h1>
          <p className="lede">A free app for collecting design inspiration. Coming soon.</p>
          {/* The download is not out: the button leads to the page that says so. */}
          <a className="button" href="/download">
            Download
          </a>
          {/* STAND-IN wording, unconfirmed. Shown by the shell on phones only. */}
          <button className="send-to-mac" type="button" data-share hidden>
            Send this page to your Mac
          </button>
        </div>
        {/* The band holding the window; the shell swaps in the live app (src/demo.html) over the
            still on a Mac-sized screen. */}
        <div className="hero-band">
          <div className="demo" data-demo="/demo">
            <Still />
          </div>
          <p className="demo-note">
            On a Mac, this window becomes the real app with a sample library. Nothing you do in it
            is kept.
          </p>
        </div>
      </section>
      <Section id="collect" title="Collect">
        <p>Save images, videos, links and notes from the browser, the Finder and your phone.</p>
      </Section>
      <Section id="organise" title="Organise">
        <p>Group references into collections and lay them out on boards.</p>
      </Section>
      <Section id="find" title="Find">
        <p>Search by words, colour and tags, and find what you saved months ago.</p>
      </Section>
      <Section id="agents" title="Agents">
        <p>
          Let the agent apps you choose read and add to your library. Access is off until you turn
          it on.
        </p>
        <p>
          <a href="/agents">Setting up agent apps</a>
        </p>
      </Section>
      <Section id="privacy" title="Privacy">
        <p>Your library stays on your Mac. There are no accounts and nothing is sent anywhere.</p>
        <p>
          <a href="/privacy">How Squurl handles your data</a>
        </p>
      </Section>
      <section id="get" className="closing" aria-labelledby="get-title">
        <h2 id="get-title">Get it</h2>
        <p>Squurl is free. The download is not out yet.</p>
        <a className="button" href="/download">
          Download
        </a>
      </section>
    </Layout>
  );
}

function Stub({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <Layout>
      <article className="stub">
        <h1>{title}</h1>
        {children}
      </article>
    </Layout>
  );
}

const PAGES: Record<PageKey, Page> = {
  index: {
    title: "Squurl",
    description: `Squurl: ${LINE} Free, coming soon.`,
    path: "/",
    body: <Home />,
  },
  privacy: {
    title: "Privacy · Squurl",
    description: "How Squurl handles your data.",
    path: "/privacy",
    body: (
      <Stub title="Privacy">
        <p>This page is a stub. The full privacy notice comes with the first release.</p>
        <p>
          Squurl keeps your library on your Mac. It has no accounts and no analytics. The only
          automatic network request it makes is the update check, which you can turn off.
        </p>
        <p>This site sets no cookies and loads nothing from other sites.</p>
      </Stub>
    ),
  },
  agents: {
    title: "Agent apps · Squurl",
    description: "Setting up agent apps with Squurl.",
    path: "/agents",
    body: (
      <Stub title="Setting up agent apps">
        <p>This page is a stub. Setup steps come with the first release.</p>
        <p>
          Agent access is off by default. You turn it on in Squurl's settings and pair each agent
          app on its own; every change an agent makes is logged and can be undone.
        </p>
      </Stub>
    ),
  },
  iphone: {
    title: "iPhone · Squurl",
    description: "Saving to Squurl from your iPhone.",
    path: "/iphone",
    body: (
      <Stub title="Saving from your iPhone">
        <p>This page is a stub. Setup steps come with the first release.</p>
        <p>
          You will be able to save from the iPhone share sheet. Saves wait in iCloud Drive until
          Squurl on your Mac picks them up; no Squurl server is involved.
        </p>
      </Stub>
    ),
  },
  download: {
    title: "Download · Squurl",
    description: "Squurl is not available to download yet.",
    path: "/download",
    body: (
      <Stub title="Download">
        <p>Squurl is not out yet, so there is nothing to download.</p>
        <p>When it is ready, this page will have the download for macOS.</p>
      </Stub>
    ),
  },
  "404": {
    title: "Not found · Squurl",
    description: "This page does not exist.",
    path: "/404",
    index: false,
    body: (
      <Stub title="Not found">
        <p>There is no page at this address.</p>
        <p>
          <a href="/">Go to the home page</a>
        </p>
      </Stub>
    ),
  },
};

export function renderPage(key: PageKey): { head: string; body: string } {
  const page = PAGES[key];
  const head = renderToStaticMarkup(
    <>
      <title>{page.title}</title>
      <meta name="description" content={page.description} />
      {page.index === false ? (
        <meta name="robots" content="noindex" />
      ) : (
        <link rel="canonical" href={`${ORIGIN}${page.path}`} />
      )}
    </>,
  );
  return { head, body: renderToStaticMarkup(page.body) };
}
