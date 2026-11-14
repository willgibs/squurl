// The interface fragments beside each chapter, as plain markup on the app's tokens (round 7 board
// R7-Site; the pairing panel follows recipes 15 and 15a). Static pictures of the interface: nothing
// here is focusable or does anything. Positions and colours live in attributes or site.css, never
// in style attributes (the CSP forbids them).
//
// Built as markup rather than from @squurl/ui: the components need the app's stylesheet and
// hydration-free class names the site cannot take within its CSS budget. They use the same
// tokens, so they cannot drift into a second visual language.
import type { ReactElement } from "react";
import { Acorn, AppIcon, DropGlyph, SearchGlyph } from "./icons.tsx";

/** A saved image, drawn as flat sample art: a ground, a disc and a bar, like the sample library. */
interface Art {
  h: number;
  bg: string;
  /** Disc: left and top as fractions of the card, size as a fraction of its width. */
  disc: [left: number, top: number, size: number, fill: string];
  bar: [height: number, fill: string];
}

/** A card at any width: the disc and bar are placed in fractions of the card, as drawn, and the
 * disc stays round (a nested square viewport sized by the card's width). */
export function ArtCard({ art }: { art: Art }): ReactElement {
  const [l, t, s, discFill] = art.disc;
  const [barH, barFill] = art.bar;
  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  return (
    <svg className="art-card" width="100%" height={art.h} aria-hidden="true">
      <rect width="100%" height="100%" fill={art.bg} />
      <svg
        x={pct(l)}
        y={pct(t)}
        width={pct(s)}
        viewBox="0 0 2 2"
        preserveAspectRatio="xMinYMin meet"
        overflow="visible"
        aria-hidden="true"
      >
        <circle cx="1" cy="1" r="1" fill={discFill} />
      </svg>
      <rect
        x="8%"
        y="92%"
        width="84%"
        height={barH}
        transform={`translate(0 ${-barH})`}
        fill={barFill}
      />
    </svg>
  );
}

const FIND_ART: Art[] = [
  { h: 160, bg: "#E4422B", disc: [0.4, 0.22, 0.5, "#141414"], bar: [2, "#141414"] },
  { h: 135, bg: "#F2C9A0", disc: [0.56, 0.18, 0.26, "#E4572E"], bar: [25, "#3B2A26"] },
  { h: 150, bg: "#161616", disc: [0.46, 0.3, 0.44, "#F2C230"], bar: [12, "#2F55D4"] },
  { h: 180, bg: "#F3D7C4", disc: [0.34, 0.26, 0.32, "#F08A5D"], bar: [5, "#1B1B1B"] },
];

/** The phone's still (handoff 5): two columns, the right one raised 36 px. */
export const PHONE_ART: [Art[], Art[]] = [
  [
    FIND_ART[0] as Art,
    FIND_ART[2] as Art,
    { h: 130, bg: "#E9DFD0", disc: [0.18, 0.3, 0.36, "#B4552D"], bar: [12, "#D8CCBA"] },
  ],
  [
    { h: 190, bg: "#1F3A2E", disc: [0.52, 0.58, 0.22, "#EDE4CF"], bar: [1, "#EDE4CF"] },
    { h: 120, bg: "#CFE3D3", disc: [0.3, 0.3, 0.4, "#1F5C3F"], bar: [5, "#2E7A55"] },
    { h: 170, bg: "#D7E1E8", disc: [0.3, 0.24, 0.4, "#4E5A63"], bar: [20, "#BEB9B0"] },
  ],
];

function Panel({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactElement | ReactElement[];
}) {
  return (
    <div className={className ? `panel ${className}` : "panel"}>
      <h3 className="fragment-title">{title}</h3>
      {children}
    </div>
  );
}

export function CollectFragment(): ReactElement {
  return (
    <div className="fragment-grid">
      <Panel title="Drop" className="collect">
        <div className="drop-target">
          <DropGlyph />
        </div>
      </Panel>
      <Panel title="Paste" className="collect">
        <div className="keys">
          <kbd className="key">⌘</kbd>
          <kbd className="key">V</kbd>
        </div>
      </Panel>
      <Panel title="Save from Chrome" className="collect">
        <ul className="context-menu" aria-label="Chrome’s menu for an image">
          <li>Copy image</li>
          <li className="context-current">
            <Acorn size={14} />
            {/* ◆ STAND-IN wording (handoff 7.4). */}
            Save to Squurl
          </li>
          <li>Inspect</li>
        </ul>
      </Panel>
      <Panel title="From your iPhone" className="collect">
        <div className="from-phone">
          <AppIcon size={64} />
          <p className="small">Share any image or link to Squurl. It waits in your Inbox.</p>
        </div>
      </Panel>
    </div>
  );
}

const COLLECTIONS = [
  ["#E4422B", "#2440C8", "#161616"],
  ["#EFE6D6", "#121212", "#1F3A2E"],
  ["#CFE3D3", "#C8A57A", "#F4EEE4"],
] as const;

/** A collection's cover: one tall image and two small ones (grid 2fr 1fr, gap 2). */
function Cover({ fills }: { fills: readonly [string, string, string] }) {
  return (
    <svg
      className="cover"
      width="100%"
      height="110"
      viewBox="0 0 90 110"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <rect width="59.3" height="110" fill={fills[0]} />
      <rect x="61.3" width="28.7" height="54" fill={fills[1]} />
      <rect x="61.3" y="56" width="28.7" height="54" fill={fills[2]} />
    </svg>
  );
}

const TAGS = ["poster", "grid", "wayfinding", "serif", "packaging", "green"];

export function OrganiseFragment(): ReactElement {
  return (
    <div className="fragment-grid">
      <Panel title="Collections">
        <div className="covers">
          {COLLECTIONS.map((fills) => (
            <Cover key={fills[0]} fills={fills} />
          ))}
        </div>
      </Panel>
      <Panel title="Boards">
        <svg className="board" width="100%" height="110" aria-hidden="true">
          <defs>
            <filter id="note-shadow" x="-20%" y="-20%" width="140%" height="160%">
              <feDropShadow dx="0" dy="4" stdDeviation="3" floodColor="#000" floodOpacity="0.2" />
            </filter>
          </defs>
          <rect x="14" y="12" width="56" height="70" rx="6" fill="#161616" />
          <rect x="80" y="26" width="70" height="50" rx="6" fill="#EFE6D6" />
          <rect
            x="160"
            y="14"
            width="64"
            height="56"
            rx="4"
            fill="#FBF1C9"
            filter="url(#note-shadow)"
          />
        </svg>
      </Panel>
      <Panel title="Tags">
        <ul className="tags" aria-label="Tags">
          {TAGS.map((t) => (
            <li key={t} className="tag">
              {t}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Inbox">
        <p className="small">
          New saves land here until you file them, so nothing gets lost in the pile.
        </p>
      </Panel>
    </div>
  );
}

const WAYS = [
  ["By text", "Including words inside images"],
  ["By colour", "Pick one, or pick from screen"],
  ["By likeness", "More like the one you’re looking at"],
] as const;

export function FindFragment(): ReactElement {
  return (
    <div className="find">
      <div className="search-field" aria-label="A search for Vermilion posters" role="img">
        <SearchGlyph />
        <span className="colour-token">
          <span className="colour-dot" />
          Vermilion
        </span>
        <span className="search-text">poster</span>
      </div>
      <div className="results">
        {FIND_ART.map((art) => (
          <div key={art.bg} className="card">
            <ArtCard art={art} />
          </div>
        ))}
      </div>
      <div className="ways">
        {WAYS.map(([title, text]) => (
          <div key={title} className="panel way">
            <h3 className="fragment-title way-title">{title}</h3>
            <p className="small">{text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

const POINTS = [
  ["Off until you turn it on", "Agents can’t reach your library until you allow it in Settings."],
  ["Each app asks once", "You see which app is asking, and where it lives on your Mac."],
  ["You choose how far it goes", "Read, Add or Organise. Nothing can delete for good."],
  ["Every action is logged", "See what happened, and undo any of it."],
] as const;

const LEVELS = [
  ["Read", "See saves, collections and boards"],
  ["Add", "Also save new items to your Inbox"],
  ["Organise", "Also tag, file, arrange and move to Trash"],
] as const;

/** The consent points beside the pairing panel (recipes 15 and 15a), on its plate. */
export function AgentsFragment(): ReactElement {
  return (
    <div className="agents">
      <ul className="points">
        {POINTS.map(([title, text]) => (
          <li key={title} className="point">
            <h3 className="fragment-title">{title}</h3>
            <p className="body-text">{text}</p>
          </li>
        ))}
      </ul>
      <figure
        className="consent-plate"
        aria-label="The request Squurl shows when an agent app asks to connect"
      >
        <div className="pairing">
          <div className="pairing-head-block">
            <div className="pairing-head">
              <span className="pairing-tile" aria-hidden="true">
                C
              </span>
              <div className="pairing-names">
                <p className="pairing-title">Claude Desktop wants to connect</p>
                <p className="pairing-sub">Through Squurl’s built-in MCP server, on this Mac</p>
              </div>
            </div>
            <div className="pairing-origin">
              <p className="pairing-path">/Applications/Claude.app</p>
              <p className="pairing-origin-note">
                Apps choose their own names. This is the file asking.
              </p>
            </div>
          </div>
          <ul className="pairing-levels" aria-label="What it can do">
            {LEVELS.map(([name, desc], i) => (
              <li key={name} className="pairing-level" data-on={i === 0 ? "" : undefined}>
                <span className="pairing-radio" />
                <span className="pairing-level-text">
                  <span className="pairing-level-name">
                    {name}
                    {i === 0 ? <span className="visually-hidden"> (chosen)</span> : null}
                  </span>
                  <span className="pairing-level-desc">{desc}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="pairing-note">
            Everything an agent does is logged and can be undone.
            <br />
            You can change or revoke this any time in Settings › Agents.
          </p>
          <div className="pairing-actions" aria-hidden="true">
            <span className="pairing-secondary">Don’t Allow</span>
            <span className="pairing-primary">Allow</span>
          </div>
        </div>
      </figure>
    </div>
  );
}

const PRIVACY = [
  ["No account", "Open it and start. There is nothing to sign up for."],
  ["No subscription", "Squurl is free."],
  [
    "Nothing leaves your Mac",
    "Your library, its search and its colour index all live on your Mac.",
  ],
] as const;

export function PrivacyFragment(): ReactElement {
  return (
    <div className="privacy-panels">
      {PRIVACY.map(([title, text]) => (
        <div key={title} className="privacy-panel">
          <h3 className="privacy-title">{title}</h3>
          <p className="body-text">{text}</p>
        </div>
      ))}
    </div>
  );
}
