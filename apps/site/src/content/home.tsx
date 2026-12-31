// The home page (docs/design/site.md). Its own words are here; every part of the app in it, and
// every picture, name and count, comes from the app and its sample library (build/parts).
import type { CSSProperties, ReactElement, ReactNode } from "react";
import type { Parts } from "../build/parts/parts.tsx";
import { Layout, released, Ways } from "./chrome.tsx";
import { AppIcon, DownloadGlyph, Pointer } from "./icons.tsx";
import { Reading, Saved } from "./reading.tsx";
import samples from "./samples.json" with { type: "json" };

export const HEADLINE = "Keep what catches your eye.";
/** What Squurl needs, wherever the site says it. */
export const NEEDS = "Free, for Macs with Apple silicon and macOS 26 or later.";
/** So many answers of one search fill the sheet beside it at any width, and no more are named. */
const SHOWN = 14;

/** The home's button leads to the download page; the download page's to the disk image. */
export function DownloadButton({ href = "/download" }: { href?: string }): ReactElement {
  return (
    <a className="ink for-mac" href={href}>
      <DownloadGlyph />
      Download for Mac
    </a>
  );
}

/** Not a Mac (a phone, or a touch screen at any width): the page offers to travel to one. */
export function SendButton(): ReactElement {
  return (
    <button className="ink for-touch" type="button" data-share>
      Send This Page to Your Mac
    </button>
  );
}

/** Hands the live app over, as large as the browser's window. */
function TryButton({ kind }: { kind: "ink" | "plain" }): ReactElement {
  return (
    <button className={`${kind} for-mac scripted`} type="button" data-try>
      Try It Here
    </button>
  );
}

const vars = (values: Record<`--${string}`, string>): CSSProperties => values as CSSProperties;

/** A part of the app, as it was drawn. Our own components' output, at build time. */
function Part({ html }: { html: string }): ReactElement {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: the app's own markup, drawn in the build
  return <div className="holds" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** What a panel lies on, by day and by night. The page's first is fetched at once. */
function Ground({
  name,
  className = "ground",
  first = false,
}: {
  name: string;
  className?: string;
  first?: boolean;
}): ReactElement {
  return (
    <picture className="under">
      <source media="(prefers-color-scheme: dark)" srcSet={`/grounds/${name}-night.webp`} />
      <img
        className={className}
        src={`/grounds/${name}.webp`}
        alt=""
        loading={first ? undefined : "lazy"}
        decoding="async"
      />
    </picture>
  );
}

function Hero(): ReactElement {
  const still = (name: string) => `/still/${name}.webp 1x, /still/${name}-2x.webp 2x`;
  return (
    <section className="hero">
      <h1 className="title">{HEADLINE}</h1>
      <p className="lede">
        Save pictures, videos and links from anywhere, and find them again by color, word or
        likeness.
      </p>
      <p className="acts">
        {released() ? (
          <>
            <DownloadButton />
            <TryButton kind="plain" />
          </>
        ) : (
          <>
            <TryButton kind="ink" />
            <a className="quiet for-mac" href="/download">
              Not out yet
            </a>
          </>
        )}
        <SendButton />
      </p>
      <div className="stage">
        <div className="window" id="live" data-demo="/demo?cards=small">
          <picture>
            <source
              media="(max-width: 767px) and (prefers-color-scheme: dark)"
              srcSet="/still/phone-dark.webp"
            />
            <source media="(max-width: 767px)" srcSet="/still/phone-light.webp" />
            <source media="(prefers-color-scheme: dark)" srcSet={still("mac-dark")} />
            <img
              className="still"
              src="/still/mac-light.webp"
              srcSet={still("mac-light")}
              alt="Squurl with a sample library of saved pictures"
              fetchPriority="high"
            />
          </picture>
          <span className="lights" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <Pointer className="hand" />
          <button
            className="take scripted"
            type="button"
            aria-label="Use the app. Press Escape inside it to leave."
          />
          <p className="drop" aria-hidden="true">
            <b>Drop a folder of pictures</b>
            It stays in this tab
          </p>
          <div className="corner scripted">
            <p role="status" hidden />
            <button type="button" data-own data-keep hidden>
              Keep as Picture
            </button>
            <button type="button" data-own data-samples hidden>
              Sample Library
            </button>
            <button className="back" type="button" aria-label="Back to Page">
              Back to Page
              <kbd>esc</kbd>
            </button>
          </div>
        </div>
      </div>
      <div className="below">
        <div className="yours for-mac scripted" id="yours">
          <p className="invites">
            Or drop{" "}
            <button className="said-so" type="button">
              a folder of your own
            </button>
            . It stays in this tab.
            <input type="file" accept="image/*" multiple tabIndex={-1} hidden />
          </p>
          <p className="has" role="status" hidden>
            <span />{" "}
            <button className="said-so" type="button" data-own data-samples hidden>
              Sample Library
            </button>
          </p>
        </div>
        <p className="note">
          {/* Where there is room, the link beside the button has said it. */}
          {released() ? null : <span className="on-touch">Not out yet. </span>}
          {NEEDS}
        </p>
      </div>
    </section>
  );
}

/**
 * All of the library at once, edge to edge (client/home/wall.ts). Without a script, and on a phone,
 * it is a still; the script takes the same one where the browser cannot draw the wall.
 */
function Everything({ parts }: { parts: Parts }): ReactElement {
  const { orders, ...wall } = parts.wall;
  const shows = `The sample library’s ${wall.pictures.length} pictures side by side, from pink over yellow, green and blue to black`;
  return (
    <section className="wall" id="wall" data-scheme="dark" data-wall={JSON.stringify(wall)}>
      <h2 className="heading">See everything at once.</h2>
      <div className="all" role="img" aria-label={shows}>
        <noscript>
          <img className="wide" src="/still/everything.webp" alt="" loading="lazy" />
        </noscript>
        <img className="tall" src="/still/everything-phone.webp" alt="" loading="lazy" />
        <div className="months" aria-hidden="true" />
      </div>
      <div className="orders scripted">
        <Part html={orders} />
      </div>
    </section>
  );
}

const WAYS = [
  { way: "color", name: "A color", says: "Pick one, and the closest matches come first." },
  { way: "word", name: "A word", says: "In a title, a tag or the picture itself." },
  {
    way: "like",
    name: "Another picture",
    says: "More Like This, or drop one on the search.",
  },
] as const;

/** The answers' own pictures, set as the script sets them, each under the shortest column. */
function Answers({ files, ratios }: { files: string[]; ratios: Parts["ratios"] }): ReactElement {
  const columns = [0, 1, 2].map(() => ({ tall: 0, files: [] as string[] }));
  for (const file of files) {
    const at = columns.reduce((a, b) => (b.tall < a.tall ? b : a));
    at.files.push(file);
    at.tall += (ratios[file] ?? 1) + 0.06;
  }
  return (
    <div className="sheet-grid" id="grid">
      {columns.map((column) => (
        <div key={column.files[0]} className="sheet-column">
          {column.files.map((file) => (
            <figure key={file} data-file={file}>
              <Saved picture={{ file, ratio: ratios[file] ?? 1 }} />
            </figure>
          ))}
        </div>
      ))}
    </div>
  );
}

const items = (n: number) => `${n} items`;

function Find({ parts }: { parts: Parts }): ReactElement {
  const { found, ratios } = parts;
  const answer = (files: string[]) => ({
    count: items(files.length),
    files: files.slice(0, SHOWN),
  });
  const answers = {
    color: Object.fromEntries(Object.entries(found.color).map(([c, f]) => [c, answer(f)])),
    word: answer(found.word),
    like: answer(found.like),
  };
  const first = found.color[found.start] ?? [];
  const named = new Set([
    ...Object.values(answers.color).flatMap((a) => a.files),
    ...answers.word.files,
    ...answers.like.files,
  ]);
  return (
    <section
      className="find"
      id="find"
      data-start={found.start}
      data-answers={JSON.stringify(answers)}
      data-ratios={JSON.stringify(
        Object.fromEntries([...named].map((f) => [f, Number((ratios[f] ?? 1).toFixed(4))])),
      )}
      data-satin={JSON.stringify(samples.satin)}
    >
      <h2 className="heading">Find it by whatever you remember.</h2>
      <div className="panel" id="finder" data-way="color">
        <div className="satin" id="satin" style={vars({ "--tint": samples.satin.color })}>
          <Ground name="silk" className="silk" />
          <Ground name="glow" className="glow" />
        </div>
        <div className="asks">
          <div className="ask" data-ask="color">
            <div className="field" inert>
              <Part html={parts.search.color} />
            </div>
            <div className="card colors">
              <Part html={parts.colors} />
            </div>
          </div>
          <div className="ask" data-ask="word" hidden inert>
            <Part html={parts.search.word} />
            <figure className="card shot">
              <Saved picture={parts.readIn} size="grid" />
              <figcaption>
                <Part html={parts.caption} />
              </figcaption>
            </figure>
          </div>
          <div className="ask" data-ask="like" hidden inert>
            <Part html={parts.search.like} />
            <div className="card label">
              <Part html={parts.inspector} />
            </div>
          </div>
        </div>
        <div className="sheet" aria-hidden="true">
          <p className="sheet-head">
            <span id="count">{items(first.length)}</span>
            <span id="order">Closest color first</span>
          </p>
          <Answers files={first.slice(0, SHOWN)} ratios={ratios} />
        </div>
      </div>
      <p className="only-heard" role="status" id="heard" />
      <ul className="three">
        {WAYS.map(({ way, name, says }) => (
          <li key={way}>
            <button type="button" data-way={way} aria-pressed={way === "color"}>
              <i />
              <b>{name}</b>
              <span>{says}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Step(props: {
  /** Which window on the dunes it is, of the four side by side. */
  at: number;
  name: string;
  kind: string;
  says: string;
  children: ReactNode;
}): ReactElement {
  return (
    <li>
      <div className={`pane ${props.kind}`} style={vars({ "--at": String(props.at) })} inert>
        <Ground name="dunes" className="dunes" />
        {props.children}
      </div>
      <h3 className="sub">{props.name}</h3>
      <p className="text">{props.says}</p>
    </li>
  );
}

/** Three pictures and the one the page follows, side by side: a tall one over a wide one, and two at the right. */
function SmallBoard({ parts }: { parts: Parts }): ReactElement {
  const [tall = "", wide = "", high = ""] = samples.beside;
  const lying = (file: string, className = "tall") => (
    <Saved picture={{ file, ratio: parts.ratios[file] ?? 1 }} className={className} />
  );
  return (
    <div className="board">
      <div>
        {lying(tall)}
        {lying(wide, "wide")}
      </div>
      <div>
        {lying(high)}
        <figure className="placed">
          <Saved picture={parts.followed} />
          <i className="grip" />
          <i className="grip" />
          <i className="grip" />
          <i className="grip" />
        </figure>
      </div>
    </div>
  );
}

function Steps({ parts }: { parts: Parts }): ReactElement {
  const { followed, shelves } = parts;
  const picture = (file: string) => ({ file, ratio: parts.ratios[file] ?? 1 });
  return (
    <section className="steps">
      <h2 className="heading">Save it now. Place it later.</h2>
      <ol className="four" id="steps">
        <Step
          at={0}
          kind="save"
          name="Save"
          says="Right-click a picture in Chrome, or drop or paste it."
        >
          <figure className="web">
            <Saved picture={followed} />
          </figure>
          <ul className="menu">
            <li>Open Image in New Tab</li>
            <li>Save Image As…</li>
            <li>Copy Image</li>
            <li className="rule" />
            <li className="on">
              <img src="/app-icon-solid.svg" width={15} height={15} alt="" loading="lazy" />
              Save Image to Squurl
            </li>
            <li className="rule" />
            <li>Inspect</li>
          </ul>
          <Pointer className="tip" />
        </Step>
        <Step
          at={1}
          kind="sort"
          name="Sort"
          says="One at a time, with a collection offered. One key files it."
        >
          {parts.steps.map(({ picture: shown, left, bar }, i) => (
            <div key={shown.file} className={i === 0 ? "sorting" : "sorting next"}>
              <div className="count">
                <Part html={left} />
              </div>
              <figure className="one">
                <Saved picture={shown} />
              </figure>
              <div className="offer">
                <Part html={bar} />
              </div>
            </div>
          ))}
        </Step>
        <Step
          at={2}
          kind="collect"
          name="Collect"
          says="Every collection is a shelf, with its pictures shown whole."
        >
          <div className="shelves">
            {shelves.map(({ name, files }, i) => (
              <div key={name}>
                <p>
                  <b>{name}</b>
                  {/* The picture has just been filed on the first. */}
                  {i === 0 ? (
                    <>
                      <span className="with">{files.length + 1}</span>
                      <span className="without" hidden>
                        {files.length}
                      </span>
                    </>
                  ) : (
                    <span>{files.length}</span>
                  )}
                </p>
                <div className="shelf">
                  {i === 0 ? <Saved picture={followed} className="new" /> : null}
                  {files.slice(0, 4).map((file) => (
                    <Saved key={file} picture={picture(file)} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Step>
        <Step
          at={3}
          kind="arrange"
          name="Arrange"
          says="Put the ones that belong together side by side on a board."
        >
          <SmallBoard parts={parts} />
        </Step>
      </ol>
    </section>
  );
}

function Boards({ parts }: { parts: Parts }): ReactElement {
  return (
    <section className="boards" id="boards">
      <div className="top">
        <h2 className="heading">Lay it out on a board.</h2>
        <p className="text">
          Put any pictures from the library side by side, then move, resize, crop and layer them.
          Guides show when an edge or a gap lines up.
        </p>
      </div>
      <div
        className="panel"
        id="table"
        role="img"
        aria-label={`An open board named ${samples.board}. A picture is moved between two others, and guides show that it lines up.`}
      >
        <div inert>
          <Part html={parts.board} />
          <Pointer className="tip" />
        </div>
      </div>
    </section>
  );
}

function Agents({ parts }: { parts: Parts }): ReactElement {
  const { board, read } = parts.said;
  const [first] = read;
  return (
    <section className="agents" id="agents">
      <h2 className="heading">An agent gets the picture, and what you saw in it.</h2>
      <div className="pairs" id="said">
        <div>
          <div
            className="plate said"
            role="img"
            aria-label={`A board named ${samples.said.board}. Under each picture stands what it is there for: “${first?.lead} · ${first?.words}”.`}
          >
            <div
              className="lies"
              style={vars({ "--x": String(first?.x), "--y": String(first?.y) })}
              data-at={JSON.stringify(read.map(({ x, y }) => [x, y]))}
              inert
            >
              <Part html={board} />
            </div>
          </div>
          <h3 className="sub">Say what each picture is for</h3>
          <p className="text">
            Its color, its type, its layout, or a line of your own. Not This says what to leave.
          </p>
        </div>
        <div>
          <div
            className="plate"
            role="img"
            aria-label="What an agent reads of one of them: the picture, what it is there for, and its colors with their shares."
          >
            <Ground name="ridge" />
            <div className="reads" inert>
              {read.map((one, i) => (
                <Reading key={one.file} read={one} first={i === 0} />
              ))}
            </div>
          </div>
          <h3 className="sub">An agent reads the same</h3>
          <p className="text">
            The picture, your words and its colors. Agents are off until you turn them on, and every
            change they make is listed. Most can be undone.
          </p>
        </div>
      </div>
    </section>
  );
}

const ASKED: readonly { asks: string; answer: ReactNode }[] = [
  {
    asks: "Where are my files?",
    answer:
      "In your Pictures folder, in one library that Squurl keeps in order. The files in it are the ones you saved, as they were. Drag them out or show them in Finder whenever you want them somewhere else.",
  },
  {
    asks: "Does it send anything anywhere?",
    answer:
      "Not your library. Squurl makes two kinds of request: the daily question about a new version, which you can turn off, and a picture or video saved by its address, which it fetches from there.",
  },
  {
    asks: "What can an agent see and do?",
    answer:
      "Nothing, until you turn agents on and allow the app. After that it can read, add or organize, whichever you chose. None can delete: at most it moves items to the Trash, where they stay for 30 days. What it reads it may send to its own service, under that service’s terms.",
  },
  {
    asks: "Why does macOS stop it the first time?",
    answer: (
      <>
        Squurl is free and is not registered with Apple, so macOS stops it once. Allowing it takes
        three steps, and <a href="/download">the download page</a> shows them.
      </>
    ),
  },
  {
    asks: "What does it need?",
    answer:
      "A Mac with Apple silicon and macOS 26 or later. To save with a right-click, Chrome with Squurl’s extension as well.",
  },
  {
    asks: "Is it really free?",
    answer:
      "Yes, with no trial, no account and no advertising. It runs on your Mac alone, so there is no server to pay for.",
  },
];

function Asked(): ReactElement {
  return (
    <section className="asked" id="questions">
      <h2 className="heading">Questions</h2>
      <div className="answers">
        {ASKED.map(({ asks, answer }, i) => (
          <details key={asks} name="asked" open={i === 0}>
            <summary>{asks}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function End(): ReactElement {
  return (
    <section className="end">
      <AppIcon size={88} />
      <h2 className="heading">Start with one picture.</h2>
      <p className="acts">
        {released() ? <DownloadButton /> : <TryButton kind="ink" />}
        <SendButton />
      </p>
      <p className="note">
        {released() ? null : "Not out yet. "}
        {NEEDS}
      </p>
    </section>
  );
}

export function Home({ parts }: { parts: Parts }): ReactElement {
  return (
    <>
      <div className="follow" id="follow" inert>
        <Ways home="#top" label="Site, while reading" />
      </div>
      <Layout
        home="#top"
        note="The pictures are a sample library made for Squurl. The brands in them are invented."
      >
        <Hero />
        <Everything parts={parts} />
        <Find parts={parts} />
        <Steps parts={parts} />
        <Boards parts={parts} />
        <Agents parts={parts} />
        <Asked />
        <End />
      </Layout>
    </>
  );
}
