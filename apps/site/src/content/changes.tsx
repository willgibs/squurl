// /changes, What's new (round 19, R19-2): every version that is out, newest first. Before the
// first release one sentence stands in, as on /download.
// The entry the address points at (/changes#v1.0, from the app's About) sits on the band with
// "Your version": CSS only, the page has no script.
import type { ReactElement } from "react";
import { type Change, formatDay } from "../build/release.ts";
import { Layout } from "./chrome.tsx";

function Entry({ change }: { change: Change }): ReactElement {
  const id = `v${change.version}`;
  return (
    <section className="entry" id={id} aria-labelledby={`${id}-title`}>
      <div className="entry-head">
        <h2 id={`${id}-title`} className="doc-h2">
          Squurl {change.version}
        </h2>
        {change.date ? <p className="small">{formatDay(change.date)}</p> : null}
        <p className="small entry-yours">Your version</p>
      </div>
      <ul className="doc-list">
        {change.changes.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}

/** `changes`: the versions that are out (shippedChanges), none before the first release. */
export function Changes({ changes }: { changes: Change[] }): ReactElement {
  if (changes.length === 0) {
    return (
      <Layout>
        <article className="doc">
          <div className="doc-head doc-head-list">
            <h1 className="doc-h1">What’s New</h1>
            <p className="doc-lede">
              Squurl is not out yet. Each version will be listed here, newest first.
            </p>
          </div>
        </article>
      </Layout>
    );
  }
  return (
    <Layout>
      <article className="doc">
        <div className="doc-head doc-head-list">
          <h1 className="doc-h1">What’s New</h1>
          <p className="doc-lede">
            What changed in each version of Squurl, newest first.{" "}
            {/* WAITING: UP1 (the update cycle is not built): "Squurl updates itself…" */}
            Squurl updates itself the next time you quit it;{" "}
            <a className="doc-link" href="/download">
              the download
            </a>{" "}
            is always the newest version.
          </p>
        </div>
        {changes.map((change) => (
          <Entry key={change.version} change={change} />
        ))}
      </article>
    </Layout>
  );
}
