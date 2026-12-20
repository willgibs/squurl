// Every content page of squurl.com, rendered to static HTML at build time (build/prerender.ts).
// Nothing here runs in the browser.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PageKey } from "../build/prerender.ts";
import { readChanges, readRelease, shippedChanges } from "../build/release.ts";
import { APPEARANCE, appearanceAttrs } from "../site.config.ts";
import { Changes } from "./changes.tsx";
import { Layout } from "./chrome.tsx";
import { Download } from "./download.tsx";
import { Agents, Guides, IPhone, Privacy } from "./guides.tsx";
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
    body: <Privacy />,
  },
  agents: {
    title: "Agent apps · Squurl",
    description: "Setting up agent apps with Squurl.",
    path: "/agents",
    body: <Agents />,
  },
  iphone: {
    title: "iPhone · Squurl",
    description: "Saving to Squurl from your iPhone.",
    path: "/iphone",
    body: <IPhone />,
  },
  guides: {
    title: "Guides · Squurl",
    description: "Every guide to Squurl, in one place.",
    path: "/guides",
    body: <Guides />,
  },
  download: {
    title: "Download · Squurl",
    description: "Free, for macOS 26 or later. Your library stays on your Mac.",
    path: "/download",
    body: <Download release={readRelease()} />,
  },
  changes: {
    title: "What’s New · Squurl",
    description: "What changed in each version of Squurl, newest first.",
    path: "/changes",
    body: <Changes changes={shippedChanges(readChanges(), readRelease())} />,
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
  const set = (scheme: string) => `/still/hero-${scheme}.webp 1x, /still/hero-${scheme}-2x.webp 2x`;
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
