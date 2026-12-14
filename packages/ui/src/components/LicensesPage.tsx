import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactElement, type Ref, useId, useState } from "react";
import { reflowLicense } from "./licenseText.ts";
import { Icon } from "./util.tsx";

/** One library as the page shows it: the license is already its name ("MIT License"). */
export interface LicenseView {
  name: string;
  version: string;
  license: string;
  text: string;
}

export interface LicensesPageProps {
  /** The page heading, where focus starts. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** The libraries in the file's order; null until the host has answered (nothing shows). */
  libraries: readonly LicenseView[] | null;
  /** The host could not read the file: its sentence stands in place of the box. */
  refused?: string | undefined;
  /** "38 libraries. The list is made from the app’s own build." */
  countLine: string;
  /** "‹ About" or Escape. */
  onBack: () => void;
}

/** One library: its row unfolds in place to the license's full text, and folds again. */
function Library({ library }: { library: LicenseView }): ReactElement {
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
          <span className="sq-licenses-name">
            <span className="sq-settings-row-title sq-licenses-title">{library.name}</span>
            <span className="sq-licenses-version">{library.version}</span>
          </span>
          <span className="sq-settings-row-detail">{library.license}</span>
        </span>
        <span className="sq-whatsnew-chevron" data-open={open ? "" : undefined}>
          <Icon icon={ChevronRight} />
        </span>
      </button>
      <div id={id} className="sq-whatsnew-unfolded" hidden={!open}>
        {open ? <pre className="sq-licenses-text">{reflowLicense(library.text)}</pre> : null}
      </div>
    </div>
  );
}

/**
 * Settings → About → Open-source licenses (board R13-3 A, w3): the libraries Squurl is built
 * with, one row each; a row unfolds to the full text, shown as plain text. In place inside
 * About with "‹ About" to go back (Escape too).
 */
export function LicensesPage(props: LicensesPageProps): ReactElement {
  const id = useId();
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
          Open-source licenses
        </h1>
        <p className="sq-agents-lede">
          Squurl is built with these libraries and uses each under the license shown. Choose one to
          read it.
        </p>
      </header>
      {props.refused ? (
        <p className="sq-licenses-refused" role="alert">
          {props.refused}
        </p>
      ) : props.libraries ? (
        <>
          {props.libraries.length > 0 ? (
            <div className="sq-agents-panel">
              {props.libraries.map((l, i) => (
                // Names may repeat across versions; the file's order is the identity.
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders.
                <Library key={i} library={l} />
              ))}
            </div>
          ) : null}
          <p className="sq-whatsnew-foot sq-licenses-foot">{props.countLine}</p>
        </>
      ) : null}
    </section>
  );
}
