import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactElement, type Ref, useId, useState } from "react";
import { Icon } from "./util.tsx";

/** One version's notes, as the app ships them (`release/changes.json`). */
export interface ReleaseNotesView {
  version: string;
  /** "Dec 1, 2026" in the person's locale; null before the release. */
  date: string | null;
  changes: readonly string[];
}

export interface WhatsNewPageProps {
  /** The page heading, where focus starts. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** Every version, newest first. */
  notes: readonly ReleaseNotesView[];
  /** "‹ About" or Escape. */
  onBack: () => void;
  /** The site's page of every version. */
  allVersionsUrl: string;
  /** Opens it through the host; absent, the link opens a new window. */
  onOpenAllVersions?: (() => void) | undefined;
}

function Changes({ list }: { list: readonly string[] }): ReactElement {
  return (
    <ul className="sq-whatsnew-list">
      {list.map((c, i) => (
        // The sentences are the app's own and may repeat; their place is their identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders.
        <li key={i}>{c}</li>
      ))}
    </ul>
  );
}

/** An earlier version: its row unfolds in place to its notes (round 13's pattern). */
function Earlier({ notes }: { notes: ReleaseNotesView }): ReactElement {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="sq-whatsnew-earlier">
      <button
        type="button"
        className="sq-unbutton sq-settings-row sq-settings-link"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="sq-settings-row-text">
          <span className="sq-settings-row-title">Version {notes.version}</span>
          {notes.date ? <span className="sq-settings-row-detail">{notes.date}</span> : null}
        </span>
        <span className="sq-whatsnew-chevron" data-open={open ? "" : undefined}>
          <Icon icon={ChevronRight} />
        </span>
      </button>
      <div id={id} className="sq-whatsnew-unfolded" hidden={!open}>
        {open ? <Changes list={notes.changes} /> : null}
      </div>
    </div>
  );
}

/**
 * Settings → About → What's new (round 13, R13-3 A, w2; round 19): the notes that come with the
 * app, newest first, in place inside About with "‹ About" to go back (Escape too). Nothing here
 * goes online; "All Versions" opens the site's page in the browser.
 */
export function WhatsNewPage(props: WhatsNewPageProps): ReactElement {
  const id = useId();
  const [latest, ...earlier] = props.notes;
  return (
    <section
      className="sq-settings-page"
      aria-labelledby={id}
      onKeyDown={(e) => {
        // Escape goes back to About; Settings stays open.
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        props.onBack();
      }}
    >
      <button type="button" className="sq-unbutton sq-whatsnew-back" onClick={props.onBack}>
        <Icon icon={ChevronLeft} />
        About
      </button>
      <header className="sq-settings-page-header">
        <h1 id={id} ref={props.headingRef} tabIndex={-1} className="sq-agents-title">
          What’s New
        </h1>
        <p className="sq-agents-lede">
          Notes for each version, newest first. They come with the app, so reading them needs no
          connection.
        </p>
      </header>
      {latest ? (
        <div className="sq-agents-panel sq-whatsnew-latest">
          <h2 className="sq-whatsnew-version">
            Version {latest.version}
            {latest.date ? <span className="sq-whatsnew-date">{latest.date}</span> : null}
          </h2>
          <Changes list={latest.changes} />
        </div>
      ) : null}
      {earlier.length > 0 ? (
        <>
          <h2 className="sq-agents-h2">Earlier versions</h2>
          <div className="sq-agents-panel">
            {earlier.map((n) => (
              <Earlier key={n.version} notes={n} />
            ))}
          </div>
        </>
      ) : null}
      <p className="sq-whatsnew-foot">
        <a
          className="sq-whatsnew-all sq-reach"
          href={props.allVersionsUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => {
            if (!props.onOpenAllVersions) return;
            e.preventDefault();
            // A double click opens the page once: its second click is not another.
            if (e.detail <= 1) props.onOpenAllVersions();
          }}
          onKeyDown={(e) => {
            if (e.repeat && e.key === "Enter") e.preventDefault();
          }}
        >
          All Versions
        </a>
      </p>
    </section>
  );
}
