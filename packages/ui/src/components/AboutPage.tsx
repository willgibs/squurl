import { ArrowUpRight, ChevronRight } from "lucide-react";
import { type ReactElement, type Ref, useId } from "react";
import { AgentMark } from "./AgentMark.tsx";
import { Icon } from "./util.tsx";

/** The site's address, opened from About. */
export const SITE_URL = "https://squurl.com";

export interface AboutPageProps {
  /** The page heading (the app's name), where focus starts. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** "Version 1.0.0 (214) · free, and stays on this Mac"; null until the app has said. */
  version: string | null;
  /** Opens the site; absent, the row is a plain link that opens a new window. */
  onOpenSite?: (() => void) | undefined;
  /** Opens the list of what changed in place (round 13, R13-3 A). */
  onWhatsNew: () => void;
  /** The "What’s new" row, where focus comes back from the list. */
  whatsNewRef?: Ref<HTMLButtonElement>;
}

/**
 * Settings → About (board R11-4, w3; round 13, R13-3 A): the app's mark, name and version, What's
 * new, and the site. NOT BUILT: "Open-source licenses" (and the "Credits" heading over it).
 */
export function AboutPage(props: AboutPageProps): ReactElement {
  const id = useId();
  const site = useId();
  const notes = useId();
  return (
    <section className="sq-settings-page" aria-labelledby={id}>
      <header className="sq-settings-about">
        <span className="sq-settings-about-mark" aria-hidden="true">
          <AgentMark />
        </span>
        <div>
          <h1 id={id} ref={props.headingRef} tabIndex={-1} className="sq-agents-title">
            Squurl
          </h1>
          {props.version ? <p className="sq-settings-about-version">{props.version}</p> : null}
        </div>
      </header>
      <div className="sq-agents-panel">
        <button
          ref={props.whatsNewRef}
          type="button"
          className="sq-unbutton sq-settings-row sq-settings-link"
          aria-describedby={notes}
          onClick={props.onWhatsNew}
        >
          <span className="sq-settings-row-text">
            <span className="sq-settings-row-title">What’s new</span>
            <span id={notes} className="sq-settings-row-detail">
              Notes for this version.
            </span>
          </span>
          <Icon icon={ChevronRight} />
        </button>
      </div>
      <div className="sq-agents-panel">
        <a
          className="sq-settings-row sq-settings-link"
          href={SITE_URL}
          target="_blank"
          rel="noreferrer"
          aria-describedby={site}
          onClick={(e) => {
            if (!props.onOpenSite) return;
            e.preventDefault();
            // A double click opens the site once: its second click is not another.
            if (e.detail <= 1) props.onOpenSite();
          }}
          onKeyDown={(e) => {
            // A held Return opens it once: the keys it repeats are not more clicks.
            if (e.repeat && e.key === "Enter") e.preventDefault();
          }}
        >
          <span className="sq-settings-row-text">
            <span className="sq-settings-row-title">squurl.com</span>
            <span id={site} className="sq-settings-row-detail">
              The site, help and source.
            </span>
          </span>
          <Icon icon={ArrowUpRight} />
        </a>
      </div>
    </section>
  );
}
