// The interface fragments beside each chapter, as plain markup on the app's tokens (round 7 board
// R7-Site; the pairing panel follows recipes 15 and 15a). Static pictures of the interface: nothing
// here is focusable or does anything. Positions and colors live in attributes or site.css, never
// in style attributes (the CSP forbids them).
//
// Built as markup rather than from @squurl/ui: the components need the app's stylesheet and
// hydration-free class names the site cannot take within its CSS budget. They use the same
// tokens, so they cannot drift into a second visual language.
import type { ReactElement } from "react";
import { AppIcon, CameraGlyph, DropGlyph, FolderGlyph, PageGlyph, SearchGlyph } from "./icons.tsx";
import {
  type Art,
  COLLECTION_COVERS,
  type Cover as CoverIds,
  FIND_COLOR,
  FIND_RESULTS,
  gridPicture,
} from "./samples.ts";

/** A card at any width: its sample picture cropped to fill, centered (an SVG image slices
 * without a style attribute). */
export function ArtCard({ art }: { art: Art }): ReactElement {
  return (
    <svg className="art-card" width="100%" height={art.h} aria-hidden="true">
      <image
        href={gridPicture(art.id)}
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid slice"
      />
    </svg>
  );
}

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
      <Panel title="Drop on the window or the Dock" className="collect">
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
      <Panel title="Right-click in Chrome" className="collect">
        {/* The extension's own item (apps/extension background.ts). */}
        <ul className="context-menu" aria-label="Chrome’s menu for an image">
          <li>Open Image in New Tab</li>
          <li className="context-current">
            <AppIcon size={16} />
            Save Image to Squurl
          </li>
          <li>Copy Image</li>
        </ul>
      </Panel>
      <Panel title="Or save the whole page" className="collect">
        <ul className="context-menu extension-panel" aria-label="Squurl’s panel in Chrome">
          <li className="extension-name">
            <AppIcon size={16} />
            Squurl
          </li>
          <li className="context-current">
            <PageGlyph />
            Save This Page
          </li>
          <li>
            <CameraGlyph />
            Capture Visible Page
          </li>
        </ul>
      </Panel>
      <Panel title="Folders Squurl watches" className="collect">
        <div className="mini-rows">
          <div className="mini-row">
            <FolderGlyph />
            <span>
              <b className="mini-strong">Screenshots</b>
              <br />
              <span className="small">Your Mac saves screenshots here</span>
            </span>
            <span className="small mini-end">Leave It</span>
          </div>
        </div>
      </Panel>
      <Panel title="From your iPhone" className="collect">
        <div className="from-phone">
          <AppIcon size={48} />
          <p className="small">
            Share a picture or link to the Squurl shortcut. It arrives in your Inbox through your
            iCloud Drive.
          </p>
        </div>
      </Panel>
    </div>
  );
}

/** A collection's cover: one tall image and two small ones (grid 2fr 1fr, gap 2), each cropped
 * to fill. */
function Cover({ ids }: { ids: CoverIds }) {
  const [tall, top, bottom] = ids;
  return (
    <svg className="cover" width="100%" height="110" aria-hidden="true">
      <image
        href={gridPicture(tall)}
        width="65.9%"
        height="110"
        preserveAspectRatio="xMidYMid slice"
      />
      <image
        href={gridPicture(top)}
        x="68.1%"
        width="31.9%"
        height="54"
        preserveAspectRatio="xMidYMid slice"
      />
      <image
        href={gridPicture(bottom)}
        x="68.1%"
        y="56"
        width="31.9%"
        height="54"
        preserveAspectRatio="xMidYMid slice"
      />
    </svg>
  );
}

const TAGS = ["poster", "grid", "wayfinding", "serif", "packaging", "green"];

export function OrganizeFragment(): ReactElement {
  return (
    <div className="fragment-grid">
      <Panel title="Collections">
        <div className="covers">
          {COLLECTION_COVERS.map((ids) => (
            <Cover key={ids[0]} ids={ids} />
          ))}
        </div>
      </Panel>
      <Panel title="One inside another">
        <div className="mini-rows mini-rows-tree">
          <div className="mini-row mini-row-parent">Typography</div>
          <div className="mini-row mini-row-child">Serif</div>
          <div className="mini-row mini-row-child">Lettering</div>
        </div>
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
          New items land here until you file them, so nothing gets lost in the pile.
        </p>
      </Panel>
      <Panel title="Hidden and Trash">
        <p className="small">
          Keep things out of sight without losing them. The Trash keeps things for 30 days, and you
          can put them back.
        </p>
      </Panel>
      <Panel title="Undo">
        <span className="toast">
          Moved 3 items to Trash.<b className="toast-action">Undo</b>
        </span>
      </Panel>
    </div>
  );
}

const WAYS = [
  ["By words", "Including the words inside pictures"],
  ["By color", "Pick a color, or one from an item"],
  ["More Like This", "Start from any item"],
] as const;

export function FindFragment(): ReactElement {
  return (
    <div className="find">
      <div
        className="search-field"
        aria-label={`A search for images in ${FIND_COLOR.name} added this year`}
        role="img"
      >
        <SearchGlyph />
        <span className="color-token chip">Images</span>
        <span className="color-token">
          <svg className="color-dot" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="7" fill={FIND_COLOR.color} />
          </svg>
          {FIND_COLOR.name}
        </span>
        <span className="color-token chip">Added this year</span>
      </div>
      <div className="results">
        {FIND_RESULTS.map((art) => (
          <div key={art.id} className="card">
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
  ["Off until you turn it on", "Agents cannot reach your library until you allow it in Settings."],
  ["Each app asks once", "You see which app is asking, and where it lives on your Mac."],
  ["You choose how far it goes", "Read, Add or Organize. No agent can delete anything forever."],
  [
    "Every action is logged",
    "See what happened, and undo a change unless the same thing was changed since.",
  ],
] as const;

const LEVELS = [
  ["Read", "See items, collections, tags and boards"],
  ["Add", "Also save new items to your Inbox"],
  ["Organize", "Also tag, file, arrange boards and move to Trash"],
] as const;

/** The request Squurl shows when an agent app asks to connect, on its plate (the home, /agents). */
export function PairingPlate(): ReactElement {
  return (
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
          Everything an agent does is logged. A change can be undone unless the same thing was
          changed since, and what it moves to the Trash is deleted after 30 days.
          <br />
          You can change or revoke this any time in Settings › Agents.
        </p>
        <div className="pairing-actions" aria-hidden="true">
          <span className="pairing-secondary">Don’t Allow</span>
          <span className="pairing-primary">Allow</span>
        </div>
      </div>
    </figure>
  );
}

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
      <PairingPlate />
    </div>
  );
}

const PRIVACY = [
  ["No account", "Open it and start. There is nothing to sign up for."],
  ["Free", "No subscription, no trial, no ads."],
  [
    "Kept on your Mac",
    "Your library, its search and its color index all live on your Mac. Squurl has no server to send them to.",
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
