import { ArrowUpRight, ChevronRight } from "lucide-react";
import {
  type ReactElement,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { BrandMark } from "./BrandMark.tsx";
import { Button } from "./Button.tsx";
import { COPIED_MS } from "./ConnectAppPanel.tsx";
import { Icon } from "./util.tsx";

/** The site's address, opened from About. */
export const SITE_URL = "https://squurl.com";
/** Says how the extension is had, whatever is out by then. */
export const EXTENSION_URL = `${SITE_URL}/download#chrome`;

export interface AboutPageProps {
  /** The page heading (the app's name), where focus starts. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** "Version 1.0.0 (214) · Squurl is free and stays on this Mac"; null until the app has said. */
  version: string | null;
  /** Opens the site; absent, the row is a plain link that opens a new window. */
  onOpenSite?: (() => void) | undefined;
  /** Opens the list of what changed in place (round 13, R13-3 A). */
  onWhatsNew: () => void;
  /** The "What’s New" row, where focus comes back from the list. */
  whatsNewRef?: Ref<HTMLButtonElement>;
  /** Opens the libraries' licenses in place; absent (a browser), the row is left out. */
  onLicenses?: (() => void) | undefined;
  /** The "Open-Source Licenses" row, where focus comes back from the list. */
  licensesRef?: Ref<HTMLButtonElement>;
  /**
   * "Copy Details": copies the details text, built before the press so the copy starts inside
   * the gesture. Resolves whether it got there. Absent, the box is left out.
   */
  onCopyDetails?: (() => Promise<boolean>) | undefined;
  /** The button reads "Copied" from the start and keeps it (stories). */
  initialCopied?: boolean;
}

const DETAILS_DETAIL =
  "The versions and counts to send when something goes wrong. Nothing in them says who you are.";

/** The Details row: one press copies once; the button reads "Copied" for two seconds. */
function DetailsBox({
  copy,
  initialCopied,
}: {
  copy: () => Promise<boolean>;
  initialCopied: boolean;
}): ReactElement {
  const note = useId();
  const [copied, setCopied] = useState(initialCopied);
  const copying = useRef(false);
  useEffect(() => {
    if (!copied || initialCopied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied, initialCopied]);
  return (
    <div className="sq-agents-panel">
      <div className="sq-settings-row">
        <div className="sq-settings-row-text">
          <span className="sq-settings-row-title">Details</span>
          <span id={note} className="sq-settings-row-detail">
            {DETAILS_DETAIL}
          </span>
        </div>
        <Button
          size="sm"
          variant="neutral"
          aria-describedby={note}
          onClick={() => {
            // Once per press: not again while a copy is on its way or the button reads "Copied"
            // (a double click, a held Return).
            if (copying.current || copied) return;
            copying.current = true;
            copy()
              .then(
                (ok) => setCopied(ok),
                () => setCopied(false),
              )
              .finally(() => {
                copying.current = false;
              });
          }}
        >
          {copied ? "Copied" : "Copy Details"}
        </Button>
      </div>
    </div>
  );
}

/**
 * The version line breaks only between its two facts, each whole on its line. Unbroken it reads
 * "Version 1.0.0 (214) · Squurl is free and stays on this Mac"; broken, the separator shows on neither
 * line (FX4 decision 5): it is its own element, measured, and only clipped from sight while the
 * facts sit on two lines, so a screen reader reads the same words. The facts are split at the last
 * " · " (the second is the host's own words; the version before it is isolated text from outside).
 */
function VersionLine({ line }: { line: string }): ReactElement {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [broken, setBroken] = useState(false);
  const at = line.lastIndexOf(" · ");
  useLayoutEffect(() => {
    const p = ref.current;
    const head = p?.closest(".sq-settings-about");
    if (!p || !head || at < 0) return;
    // Every width read here is the element's own, whichever way the line is drawn, so the
    // answer never depends on the last one: the facts and the separator side by side, against
    // the room from the line's start to the header's end.
    const measure = () => {
      const [first, sep, second] = [...p.children].map((c) => c.getBoundingClientRect().width);
      const room =
        head.getBoundingClientRect().right -
        Number.parseFloat(getComputedStyle(head).paddingRight || "0") -
        p.getBoundingClientRect().left;
      setBroken((first ?? 0) + (sep ?? 0) + (second ?? 0) > room + 0.5);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(head);
    watch.observe(p);
    return () => watch.disconnect();
  }, [at]);
  if (at < 0) return <p className="sq-settings-about-version">{line}</p>;
  return (
    <p ref={ref} className="sq-settings-about-version" data-broken={broken ? "" : undefined}>
      <span className="sq-settings-about-fact">{line.slice(0, at)}</span>
      <span className="sq-settings-about-sep"> · </span>
      <span className="sq-settings-about-fact">{line.slice(at + 3)}</span>
    </p>
  );
}

/**
 * Settings → About (board R11-4, w3; round 13, R13-3 A): the app's mark, name and version, What's
 * new, Credits (the open-source licenses, the site) and Details (Copy details).
 */
export function AboutPage(props: AboutPageProps): ReactElement {
  const id = useId();
  const site = useId();
  const notes = useId();
  const libs = useId();
  return (
    <section className="sq-settings-page" aria-labelledby={id}>
      <header className="sq-settings-about">
        <span className="sq-settings-about-mark" aria-hidden="true">
          <BrandMark height={40} />
        </span>
        <div>
          <h1 id={id} ref={props.headingRef} tabIndex={-1} className="sq-agents-title">
            Squurl
          </h1>
          {props.version ? <VersionLine line={props.version} /> : null}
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
            <span className="sq-settings-row-title">What’s New</span>
            <span id={notes} className="sq-settings-row-detail">
              Notes for this version.
            </span>
          </span>
          <Icon icon={ChevronRight} />
        </button>
      </div>
      <h2 className="sq-agents-h2">Credits</h2>
      <div className="sq-agents-panel">
        {props.onLicenses ? (
          <button
            ref={props.licensesRef}
            type="button"
            className="sq-unbutton sq-settings-row sq-settings-link"
            aria-describedby={libs}
            onClick={props.onLicenses}
          >
            <span className="sq-settings-row-text">
              <span className="sq-settings-row-title">Open-Source Licenses</span>
              <span id={libs} className="sq-settings-row-detail">
                The libraries Squurl is built with, and their licenses.
              </span>
            </span>
            <Icon icon={ChevronRight} />
          </button>
        ) : null}
        {/* The sample library's pictures: a plain row, in the site's words for them. */}
        <div className="sq-settings-row">
          <div className="sq-settings-row-text">
            <span className="sq-settings-row-title">Sample Pictures</span>
            <span className="sq-settings-row-detail">
              Original pictures, with invented brands in them.
            </span>
          </div>
        </div>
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
      {props.onCopyDetails ? (
        <DetailsBox copy={props.onCopyDetails} initialCopied={props.initialCopied ?? false} />
      ) : null}
    </section>
  );
}
