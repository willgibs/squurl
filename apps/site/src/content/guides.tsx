// The guides, /iphone, /work, /agents and /privacy, in the home's chapter language (round 19,
// board 3, option A): a page head, then sections, each a heading and prose with an optional
// fragment beside it. Every factual sentence was checked against the code (lane SW3).
import type { ReactElement, ReactNode } from "react";
import type { Parts } from "../build/parts/parts.tsx";
import { SHORTCUT_URL } from "../site.config.ts";
import { Layout } from "./chrome.tsx";
import { qrMatrix, qrPath } from "./qr.ts";
import { Reading, Saved } from "./reading.tsx";

/** The one list of guides: each guide below and the page at /guides read it. */
export const GUIDES = [
  {
    key: "iphone",
    path: "/iphone",
    title: "Save from your iPhone",
    summary: "Share a picture or a link on your iPhone, and it arrives in Squurl on your Mac.",
    lede: "A shortcut on your iPhone saves pictures and links to your iCloud Drive. Squurl on your Mac picks them up and puts them in your Inbox. No Squurl server is involved.",
  },
  {
    key: "work",
    path: "/work",
    title: "Work with what you saved",
    summary:
      "Keep a picture in sight over any app, say what each one is for, and file the screenshots of one app together.",
    lede: "What you saved is there for something you make. These are the ways to have it beside you while you do.",
  },
  {
    key: "agents",
    path: "/agents",
    title: "Let your AI agent work with your library",
    summary: "Connect an agent app, choose what it can do, and see and undo what it did.",
    lede: "Squurl has an MCP server built in. An agent app on this Mac, such as Claude Desktop, Claude Code, Cursor or VS Code, can search your library, add to it and organize it, once you allow it.",
  },
  {
    key: "privacy",
    path: "/privacy",
    title: "Your library stays on your Mac",
    summary: "What Squurl keeps, the three things it fetches, and who can see what.",
    lede: "Squurl is free and has no account. Here is everything it keeps, everything it fetches, and who can see what.",
  },
] as const;
type GuideKey = (typeof GUIDES)[number]["key"];

function guideOf(key: GuideKey) {
  return GUIDES.find((g) => g.key === key) ?? GUIDES[0];
}

/** /guides: every guide, by its own title and summary. */
export function Guides(): ReactElement {
  return (
    <Layout>
      <article className="doc">
        <div className="doc-head doc-head-list">
          <h1 className="doc-h1">Guides</h1>
        </div>
        {GUIDES.map((g) => (
          <section className="entry" key={g.key} aria-labelledby={`${g.key}-guide`}>
            <h2 id={`${g.key}-guide`} className="doc-h2">
              <a className="doc-link" href={g.path}>
                {g.title}
              </a>
            </h2>
            <p className="doc-p">{g.summary}</p>
          </section>
        ))}
        <p className="doc-p">
          What changed in each version is in{" "}
          <a className="doc-link" href="/changes">
            What’s New
          </a>
          .
        </p>
      </article>
    </Layout>
  );
}

function Guide(props: {
  eyebrow: string;
  guide: GuideKey;
  after?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <Layout>
      <article className="doc guide">
        <div className="doc-head">
          <p className="eyebrow">{props.eyebrow}</p>
          <h1 className="doc-h1">{guideOf(props.guide).title}</h1>
          <p className="doc-lede">{guideOf(props.guide).lede}</p>
          {props.after}
        </div>
        {props.children}
      </article>
    </Layout>
  );
}

function Section(props: {
  id: string;
  title: string;
  fragment?: ReactNode;
  children: ReactNode;
}): ReactElement {
  const title = (
    <h2 id={props.id} className="doc-h2">
      {props.title}
    </h2>
  );
  // With nothing to show, the words stand where that would, beside their heading (as on /guides).
  return props.fragment ? (
    <section className="guide-sec" aria-labelledby={props.id}>
      <div className="guide-col">
        {title}
        {props.children}
      </div>
      <div className="guide-frag">{props.fragment}</div>
    </section>
  ) : (
    <section className="guide-sec guide-sec-words" aria-labelledby={props.id}>
      {title}
      <div className="guide-col">{props.children}</div>
    </section>
  );
}

function Steps({ steps }: { steps: readonly string[] }): ReactElement {
  return (
    <ol className="guide-steps">
      {steps.map((step, i) => (
        <li key={step}>
          <span className="guide-n" aria-hidden="true">
            {i + 1}
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}

function List({ items }: { items: readonly ReactNode[] }): ReactElement {
  return (
    <ul className="doc-list">
      {items.map((item, i) => (
        // The lists are fixed text: the index is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed content
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

/** Settings › Agents' switch, on (AgentsPage in @squurl/ui). */
function AllowAgents(): ReactElement {
  return (
    <div className="guide-row guide-row-tall">
      <span>
        <strong>Allow agents</strong>
        <br />
        <span className="small">Off disconnects every app at once</span>
      </span>
      <span className="guide-switch" aria-hidden="true" />
    </div>
  );
}

/** Where the library is, as Settings has it (GeneralPage in @squurl/ui). */
function Location(): ReactElement {
  return (
    <div className="guide-row guide-row-tall">
      <span>
        <strong>Location</strong>
        <br />
        <span className="small">/Volumes/T7/Main.squurllibrary</span>
      </span>
      <span className="small">Open Another Library…</span>
    </div>
  );
}

/** Connect an app's list, in the panel's order (ConnectAppPanel in @squurl/ui). */
const APPS = ["Claude Desktop", "Claude Code", "Cursor", "VS Code"] as const;

function AppList(): ReactElement {
  return (
    <ul className="guide-mini">
      {APPS.map((name) => (
        <li key={name} className="guide-row">
          <span className="guide-tile" aria-hidden="true">
            {name[0]}
          </span>
          {name}
          <span className="small">Copy Setup</span>
        </li>
      ))}
    </ul>
  );
}

/** A part of the app, for what it shows: nothing in it can be used. */
function PartPlate(props: { says: string; html: string; className?: string }): ReactElement {
  return (
    <div className={props.className} role="img" aria-label={props.says}>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: the app's own markup, drawn in the build */}
      <div inert dangerouslySetInnerHTML={{ __html: props.html }} />
    </div>
  );
}

const CLI_LINE = "squurl search poster --json";
const CLI_COLOR_LINE = "squurl search --color 1f6feb";

const ASKS = [
  ["“Make the header like the ones I have selected in Squurl.”", "Needs Read"],
  ["“Find the posters I saved last month with a lot of orange in them.”", "Needs Read"],
  [
    "“Gather references for the Harbor festival project into a new collection called Harbor festival.”",
    "Needs Organize",
  ],
  [
    "“Make me a board of everything green in Posters, biggest first, and leave a note why.”",
    "Needs Organize",
  ],
  [
    "“Build the label from my board Vessels: take from each picture only what I say there.”",
    "Needs Read",
  ],
  ["“Tag everything in my Inbox that has hand-drawn lettering as lettering.”", "Needs Organize"],
] as const;

/** The app's own request, what an agent reads and what it did, as they were drawn (build/parts). */
export function Agents(props: Pick<Parts, "pairing" | "session" | "said">): ReactElement {
  const [read] = props.said.read;
  return (
    <Guide eyebrow="Agents" guide="agents">
      <Section id="connect" title="Connect an app" fragment={<AppList />}>
        <Steps
          steps={[
            "In Squurl, open Settings, then Agents, and turn on Allow agents.",
            "Choose Connect an App, pick your app and copy the setup into it. Squurl does not change other apps’ settings.",
            "The first time your app reaches Squurl, Squurl asks. Choose Read, Add or Organize, then Allow. Each app asks once.",
          ]}
        />
      </Section>
      <Section
        id="ask"
        title="Things to ask"
        fragment={
          <ul className="guide-asks">
            {ASKS.map(([ask, scope]) => (
              <li key={ask} className="guide-ask">
                {ask}
                <span>{scope}</span>
              </li>
            ))}
          </ul>
        }
      >
        <p className="doc-p">
          Ask in your own words, in the app you already use. An app you allow can ask Squurl what
          you have selected or open, so “these” is enough.
        </p>
      </Section>
      <Section
        id="for"
        title="Say what each picture is for"
        fragment={
          read ? (
            <div
              role="img"
              aria-label={`What an agent reads of a picture: ${read.lead}, ${read.words}, and the picture’s colors with their shares.`}
            >
              <div className="reads">
                <Reading read={read} first />
              </div>
            </div>
          ) : null
        }
      >
        <p className="doc-p">
          On a board, choose a picture and press Take…, then a word such as Color or Type, or write
          a line of your own. An agent that reads the board gets each picture as you cropped it, the
          colors of that part and your words, in one answer.
        </p>
        <p className="doc-p">
          Not This tells it what to leave. Where you said nothing, it is told to ask you rather than
          guess.
        </p>
      </Section>
      <Section
        id="can"
        title="What an agent can do"
        fragment={
          <PartPlate
            className="consent-plate"
            says="Squurl’s question when an app asks to connect"
            html={props.pairing}
          />
        }
      >
        <p className="doc-p">When an app first connects, you choose how far it goes.</p>
        <List
          items={[
            <>
              <strong>Read</strong> searches and looks at your items, collections, tags and boards,
              and reads what each picture on a board is there for.
            </>,
            <>
              <strong>Add</strong> also saves new things to your Inbox.
            </>,
            <>
              <strong>Organize</strong> also tags, files into collections, describes pictures,
              arranges boards and moves to Trash.
            </>,
          ]}
        />
      </Section>
      <Section id="cant" title="What it cannot do" fragment={<AllowAgents />}>
        <List
          items={[
            "Reach your library while Allow agents is off, or before you allow the app.",
            "Delete anything forever. What it moves to the Trash stays there for 30 days, so you can put it back; then Squurl deletes it.",
            "Change Squurl’s settings, or allow another app.",
            "See anything on your Mac outside your library.",
          ]}
        />
      </Section>
      <Section
        id="undo"
        title="Undo what it did"
        fragment={
          <PartPlate says="One session of an agent in Settings, Activity" html={props.session} />
        }
      >
        <p className="doc-p">
          Settings, then Activity, lists every change agents made, newest first, kept on this Mac
          for 30 days. Press a change to see its items. Undo one change or a whole session.
        </p>
      </Section>
      <Section
        id="cli"
        title="The command line"
        fragment={
          <div className="guide-lines">
            {[CLI_LINE, CLI_COLOR_LINE].map((line) => (
              <div key={line} className="code-line">
                <code>{line}</code>
                <button className="code-copy" type="button" data-copy={line}>
                  Copy
                </button>
              </div>
            ))}
          </div>
        }
      >
        <p className="doc-p">
          Squurl also has a command line, <code>squurl</code>, for Terminal and scripts: search,
          add, tag, find similar, find by color and undo. It pairs like any other app, and its
          changes appear in Activity too.
        </p>
      </Section>
    </Guide>
  );
}

/** A picture in its bare window, over a drawing of any other app. */
function InSight(): ReactElement {
  return (
    <div
      className="guide-sight"
      role="img"
      aria-label="A saved picture in a small window of its own, over the window of another app"
    >
      <div className="guide-sight-app">
        <i />
        <i />
        <i />
        <b />
        <b />
        <b />
      </div>
      <img
        src="/samples/grid/flora-03.webp"
        width={640}
        height={768}
        alt=""
        loading="lazy"
        decoding="async"
      />
    </div>
  );
}

/** Four screenshots of the sample library's ferry app, as the Inbox has them. */
function Stack(): ReactElement {
  return (
    <div className="guide-stack" role="img" aria-label="Screenshots of one app, as one stack">
      <img
        src="/samples/grid/ui-43.webp"
        width={640}
        height={400}
        alt=""
        loading="lazy"
        decoding="async"
      />
    </div>
  );
}

/** Two pictures of a board, each with its caption (`writeTake` in @squurl/canvas). */
function Captioned({ read }: Parts["said"]): ReactElement {
  const shown = [read[0], read.find((one) => one.avoid)].flatMap((one) => one ?? []);
  return (
    <div className="guide-captioned">
      {shown.map((one) => (
        <figure key={one.file}>
          <Saved picture={one} size="grid" />
          <figcaption>
            <b className={one.avoid ? "guide-not" : undefined}>{one.lead}</b> · {one.words}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/** What was said of the pictures comes from the sample library (build/parts). */
export function Work({ said }: Pick<Parts, "said">): ReactElement {
  return (
    <Guide eyebrow="At work" guide="work">
      <Section id="sight" title="Keep a picture in sight" fragment={<InSight />}>
        <p className="doc-p">
          Right-click a picture, a GIF or a video and choose Keep in Sight. It stays over every
          other app, in a bare window of its own, while you work under it.
        </p>
        <p className="doc-p">
          Drag it where you want it, and pinch or scroll on it to size it. D dims it, L lets clicks
          through to the app below, and Escape closes it. Five can be in sight at once. The Window
          menu brings them all back, or closes them.
        </p>
      </Section>
      <Section id="for" title="Say what each picture is for" fragment={<Captioned {...said} />}>
        <p className="doc-p">
          On a board, choose a picture and press Take…, or W. Press a word, add a line of your own,
          and both stand under the picture as its caption, also when you present the board and in
          its PDF.{" "}
          <a className="doc-link" href="/agents#for">
            An agent you allow reads them too
          </a>
          .
        </p>
      </Section>
      <Section id="send" title="Show a board to someone">
        <p className="doc-p">
          Press Export on a board. Picture saves all of it, or one frame. PDF gives each frame a
          page. Movie goes from frame to frame as Present does, wide, square or tall. Each is a file
          on your Mac, to send as you like.
        </p>
      </Section>
      <Section id="screenshots" title="Screenshots of one app" fragment={<Stack />}>
        <p className="doc-p">
          Taken one soon after another, they stand in the Inbox as one stack. Open it to see them in
          the order you took them. When you sort, one key files them all, or go One by One.
        </p>
      </Section>
      <Section id="project" title="One project at a time">
        <p className="doc-p">
          Right-click a collection and choose Save New Items Here. What you save goes there, until
          you choose it again.
        </p>
      </Section>
      <Section id="folders" title="Folders you already have">
        <p className="doc-p">
          Drop a folder or an Eagle library on Squurl, and each folder in it becomes a collection. A
          deeper one is called by its way there, such as Logos / Old / 2019.
        </p>
      </Section>
      <Section id="hide" title="Keep a collection out of sight">
        <p className="doc-p">
          Right-click a collection and choose Hide. It waits under Hidden, and agents are not told
          of it. It is out of sight, not locked: its files stay where they are in Finder.
        </p>
      </Section>
      <Section id="maker" title="Who made it">
        <p className="doc-p">
          Squurl keeps the maker a file or a page names, under the title. Press the name to see
          everything by them. A board’s PDF can end with its credits: each picture with its title,
          its maker and its site.
        </p>
      </Section>
    </Guide>
  );
}

/** Settings › Capture's iPhone section once something has arrived (CapturePage in @squurl/ui). */
function CapturePhone(): ReactElement {
  return (
    <div className="guide-mini">
      <strong className="guide-mini-title">From your iPhone</strong>
      <div className="guide-row guide-row-tall">
        <span className="guide-tile" aria-hidden="true">
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="5" y="2" width="14" height="20" rx="2" />
            <path d="M12 18h.01" />
          </svg>
        </span>
        <span>
          <strong>Last arrived 2 minutes ago · 14 items</strong>
          <br />
          <span className="small">
            Each one leaves iCloud Drive › Shortcuts › Squurl once it is added.
          </span>
        </span>
      </div>
    </div>
  );
}

/** About 150 px on whole pixels per module (round 19's drawing), on white. */
function QRCode({ text }: { text: string }): ReactElement {
  const matrix = qrMatrix(text);
  const n = matrix.length;
  const size = n * Math.max(4, Math.round(150 / n));
  return (
    <div className="guide-qr">
      <svg
        role="img"
        aria-label="QR code"
        width={size}
        height={size}
        viewBox={`0 0 ${n} ${n}`}
        shapeRendering="crispEdges"
      >
        <path className="guide-qr-on" d={qrPath(matrix)} />
      </svg>
    </div>
  );
}

/** The QR code on a wide screen, the button on a phone; neither without the Shortcut's address. */
function AddShortcut({ url }: { url: string }): ReactElement {
  return (
    <>
      <div className="guide-wide">
        <QRCode text={url} />
        <p className="doc-p">Point your iPhone’s camera here to add the shortcut.</p>
      </div>
      <div className="guide-phone">
        <a className="ink" href={url}>
          Add the Shortcut
        </a>
        <p className="small">Opens the Shortcuts app.</p>
      </div>
    </>
  );
}

export function IPhone({
  shortcutUrl = SHORTCUT_URL,
}: {
  shortcutUrl?: string | null;
}): ReactElement {
  return (
    <Guide
      eyebrow="iPhone"
      guide="iphone"
      after={shortcutUrl ? <AddShortcut url={shortcutUrl} /> : null}
    >
      <Section id="set-up" title="Set it up" fragment={<CapturePhone />}>
        <Steps
          steps={[
            "Add the shortcut, then tap Add Shortcut.",
            "On your Mac, open Squurl’s Settings, then Capture, and under From your iPhone choose Done.",
            "On your iPhone, share a picture or a link and choose Save to Squurl. It arrives in your Inbox.",
          ]}
        />
        <p className="doc-p">
          Saving for one project? In Squurl, right-click its collection and choose Save New Items
          Here. What you save on your iPhone, in Chrome or on your Mac goes there, until you choose
          it again.
        </p>
      </Section>
      <Section id="needs" title="What it needs">
        <p className="doc-p">
          iCloud Drive turned on, on your iPhone and on your Mac, signed in to the same Apple
          Account. The Shortcuts app, which comes with iPhone.
        </p>
      </Section>
      <Section id="trouble" title="If something does not arrive">
        <div className="guide-trouble">
          <p className="doc-p">
            <strong>Saved, but nothing arrived?</strong> Open Squurl on your Mac. What you save
            while it is closed arrives when it opens.
          </p>
          <p className="doc-p">
            <strong>Still nothing after a few minutes?</strong> Check that iCloud Drive is on, on
            both, with the same Apple Account.
          </p>
          <p className="doc-p">
            <strong>No Save to Squurl in the share sheet?</strong> Scroll the share sheet to the
            end, tap Edit Actions and add it.
          </p>
        </div>
      </Section>
    </Guide>
  );
}

export function Privacy(): ReactElement {
  return (
    <Guide eyebrow="Privacy" guide="privacy">
      <Section id="stays" title="What stays on your Mac">
        <p className="doc-p">
          Everything you save, its tags and collections, the words read from your pictures, the
          color index and the search all live in your library, on this Mac. There is no Squurl
          server, and Squurl sends none of it anywhere.
        </p>
        <p className="doc-p">
          To show everything at once, Squurl keeps small copies of your pictures in this Mac’s
          caches folder, outside your library. When you delete a picture for good, its copy is
          deleted too. When you throw a whole library away, its copies go the next time Squurl opens
          a library.
        </p>
        <p className="doc-p">
          If Squurl watches the folder your screenshots go to, it notices which app is in front, so
          that a screenshot carries the name of the app it shows. It remembers the last five minutes
          and writes down that one name, with the screenshot in your library.
        </p>
      </Section>
      <Section id="another-disk" title="Keep it on another disk" fragment={<Location />}>
        <p className="doc-p">
          Quit Squurl, drag your library from the Squurl folder in Pictures to the other disk, and
          double-click it there. Squurl says where it is and when it was last changed, and opens it
          once you press Open. Open Another Library, in the File menu, does the same.
        </p>
        <p className="doc-p">
          Finder copies what you drag to another disk, so the first library stays where it was. Look
          through the new one before you throw the first away. When the disk is not connected,
          Squurl says so, and opens your library when it is back.
        </p>
      </Section>
      <Section id="fetches" title="The three things Squurl fetches">
        <List
          items={[
            <>
              <strong>An update check, once a day.</strong> Squurl asks squurl.com whether a newer
              version exists and downloads it when there is one. The request says which Squurl you
              have and the languages set on your Mac. You can turn it off in Settings.
            </>,
            <>
              <strong>A picture or video saved by its address.</strong> When you save one with the
              Chrome extension, or an agent app adds one from the web, Squurl downloads it from its
              address, without cookies. A saved link is kept as its address; saving it visits
              nothing.
            </>,
            <>
              <strong>The picture of a saved link, when you press Get Picture.</strong> Squurl
              visits the page once, reads the top of it and downloads the one picture it offers for
              sharing, without cookies. The site, and the one that holds the picture, see a request
              from your Mac. Squurl never does this by itself.
            </>,
          ]}
        />
      </Section>
      <Section id="chrome" title="The Chrome extension">
        <p className="doc-p">
          It sees a page only when you use it there: when you right-click and choose Save to Squurl,
          or open its panel. When you save the page itself, it also takes a picture of what the tab
          shows, unless you turn that off in its panel. What you save goes to Squurl on this Mac and
          nowhere else. It does not read your history or any other page.
        </p>
        <p className="doc-p">
          It runs nothing in a page until you save something there or press one of two buttons. With
          a picture, a video or the page, it reads who the page says made it. Capture Whole Page
          scrolls the page to its end and back. Choose Pictures looks for the page’s pictures and
          videos, their sizes, descriptions and makers, and Chrome loads them once more, without
          cookies, to show them to you.
        </p>
      </Section>
      <Section id="agents" title="Agents" fragment={<AllowAgents />}>
        <p className="doc-p">
          Agent apps cannot reach your library until you turn on Allow agents and allow each app,
          once. You choose Read, Add or Organize. What an agent searches, looks at and changes is
          listed in Activity for 30 days, and a change can be undone there. What you have selected
          or open, Squurl tells an app only when it asks. Turning agents off disconnects every app
          at once.
        </p>
        <p className="doc-p">
          An agent app may send what it reads to its own service, under its own terms.
        </p>
      </Section>
      <Section id="iphone" title="Your iPhone">
        <p className="doc-p">
          Items from the shortcut travel through your own iCloud Drive, from your iPhone to your
          Mac.
        </p>
      </Section>
      <Section id="site" title="This site">
        <p className="doc-p">
          squurl.com sets no cookies and runs no analytics. Like any website, the company that hosts
          it sees the requests it serves, the update check among them. Squurl and its updates are
          downloaded from GitHub.
        </p>
      </Section>
    </Guide>
  );
}
