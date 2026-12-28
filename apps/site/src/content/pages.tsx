// Every content page of squurl.com, rendered to static HTML at build time (build/prerender.ts).
// Nothing here runs in the browser.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Parts } from "../build/parts/parts.tsx";
import type { PageKey } from "../build/prerender.ts";
import { readChanges, readRelease, shippedChanges } from "../build/release.ts";
import { Changes } from "./changes.tsx";
import { Layout } from "./chrome.tsx";
import { Download } from "./download.tsx";
import { Agents, Guides, IPhone, Privacy, Work } from "./guides.tsx";
import { Home, NEEDS } from "./home.tsx";

const ORIGIN = "https://squurl.com";

interface Page {
  title: string;
  description: string;
  /** The path the page is served at (dist/<key>.html). */
  path: string;
  index?: boolean;
  /** `parts` only on the pages that show some of the app (build/prerender.ts WITH_PARTS). */
  body: (parts: Parts | null) => ReactElement;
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

function NotDrawn(): never {
  throw new Error("a page that shows parts of the app was rendered without them");
}

const PAGES: Record<PageKey, Page> = {
  index: {
    title: "Squurl",
    description:
      "A free Mac app for collecting pictures, videos and links, and finding them again.",
    path: "/",
    body: (parts) => (parts ? <Home parts={parts} /> : <NotDrawn />),
  },
  privacy: {
    title: "Privacy · Squurl",
    description: "How Squurl handles your data.",
    path: "/privacy",
    body: () => <Privacy />,
  },
  work: {
    title: "At work · Squurl",
    description: "Having what you saved beside you while you make something.",
    path: "/work",
    body: (parts) => (parts ? <Work said={parts.said} /> : <NotDrawn />),
  },
  agents: {
    title: "Agent apps · Squurl",
    description: "Setting up agent apps with Squurl.",
    path: "/agents",
    body: (parts) =>
      parts ? (
        <Agents pairing={parts.pairing} session={parts.session} said={parts.said} />
      ) : (
        <NotDrawn />
      ),
  },
  iphone: {
    title: "iPhone · Squurl",
    description: "Saving to Squurl from your iPhone.",
    path: "/iphone",
    body: () => <IPhone />,
  },
  guides: {
    title: "Guides · Squurl",
    description: "Every guide to Squurl, in one place.",
    path: "/guides",
    body: () => <Guides />,
  },
  download: {
    title: "Download · Squurl",
    description: `${NEEDS} Your library stays on your Mac.`,
    path: "/download",
    body: () => <Download release={readRelease()} />,
  },
  changes: {
    title: "What’s New · Squurl",
    description: "What changed in each version of Squurl, newest first.",
    path: "/changes",
    body: () => <Changes changes={shippedChanges(readChanges(), readRelease())} />,
  },
  "404": {
    title: "Not found · Squurl",
    description: "This page does not exist.",
    path: "/404",
    index: false,
    body: () => (
      <Stub title="Not found">
        <p>There is no page at this address.</p>
        <p>
          <a href="/">Go to the home page</a>
        </p>
      </Stub>
    ),
  },
};

export function renderPage(key: PageKey, parts: Parts | null): { head: string; body: string } {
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
  return { head, body: renderToStaticMarkup(page.body(parts)) };
}
