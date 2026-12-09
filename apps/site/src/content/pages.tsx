// Every content page of squurl.com, rendered to static HTML at build time (build/prerender.ts).
// Nothing here runs in the browser.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PageKey } from "../build/prerender.ts";
import { readChanges, readRelease } from "../build/release.ts";
import { APPEARANCE, appearanceAttrs } from "../site.config.ts";
import { Changes } from "./changes.tsx";
import { Layout } from "./chrome.tsx";
import { Download } from "./download.tsx";
import { HEADLINE, Home } from "./home.tsx";

const ORIGIN = "https://squurl.com";

interface Page {
  title: string;
  description: string;
  /** The path the page is served at (dist/<key>.html). */
  path: string;
  index?: boolean;
  body: ReactElement;
}

function Stub({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <Layout>
      <article className="stub">
        <h1 className="stub-title">{title}</h1>
        {children}
      </article>
    </Layout>
  );
}

const PAGES: Record<PageKey, Page> = {
  index: {
    title: "Squurl",
    description: `Squurl: ${HEADLINE} Free and private.`,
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
    description: "Free, for macOS 26 or later. Your library stays on your Mac.",
    path: "/download",
    body: <Download release={readRelease()} />,
  },
  changes: {
    title: "What’s new · Squurl",
    description: "What changed in each version of Squurl, newest first.",
    path: "/changes",
    body: <Changes changes={readChanges()} />,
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

/** The home page's still, fetched early on screens that show it (site.css draws it). */
function StillPreload(): ReactElement {
  const set = (scheme: string) => `/still/hero-${scheme}.webp 1x, /still/hero-${scheme}@2x.webp 2x`;
  if (APPEARANCE === "light") {
    return <link rel="preload" as="image" imageSrcSet={set("light")} media="(min-width: 768px)" />;
  }
  return (
    <>
      <link
        rel="preload"
        as="image"
        imageSrcSet={set("light")}
        media="(min-width: 768px) and (prefers-color-scheme: light)"
      />
      <link
        rel="preload"
        as="image"
        imageSrcSet={set("dark")}
        media="(min-width: 768px) and (prefers-color-scheme: dark)"
      />
    </>
  );
}

export function renderPage(key: PageKey): {
  head: string;
  body: string;
  htmlAttrs: string;
  colorScheme: string;
} {
  const page = PAGES[key];
  const { html, colorScheme } = appearanceAttrs(APPEARANCE);
  const head = renderToStaticMarkup(
    <>
      <title>{page.title}</title>
      <meta name="description" content={page.description} />
      {page.index === false ? (
        <meta name="robots" content="noindex" />
      ) : (
        <link rel="canonical" href={`${ORIGIN}${page.path}`} />
      )}
      {key === "index" ? <StillPreload /> : null}
    </>,
  );
  return { head, body: renderToStaticMarkup(page.body), htmlAttrs: html, colorScheme };
}
