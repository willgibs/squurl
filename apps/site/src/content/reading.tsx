// What an agent reads of one picture on a board (`get_references`), as the home page and /agents show it.
import type { CSSProperties, ReactElement } from "react";
import type { Parts, Picture } from "../build/parts/parts.tsx";

/** A sample picture, small (320 px wide) or as a card has it (640 px). */
export function Saved({
  picture: { file, ratio },
  size = "small",
  className,
  style,
}: {
  picture: Pick<Picture, "file" | "ratio">;
  size?: "small" | "grid";
  className?: string;
  style?: CSSProperties;
}): ReactElement {
  const width = size === "small" ? 320 : 640;
  return (
    <img
      className={className}
      style={style}
      src={`/samples/${size}/${file}.webp`}
      width={width}
      height={Math.round(width * ratio)}
      alt=""
      loading="lazy"
      decoding="async"
    />
  );
}

/** The picture, what it is there for, and its colors by their shares. */
export function Reading({
  read,
  first = false,
}: {
  read: Parts["said"]["read"][number];
  /** The one that shows. */
  first?: boolean;
}): ReactElement {
  const { lead, words, colors, name, maker } = read;
  return (
    <div className="read" data-on={first ? "" : undefined}>
      <div className="read-top">
        <Saved picture={read} size="grid" />
        <div>
          <p className="read-lead">{lead}</p>
          <p className="read-words">{words}</p>
          <p className="read-name">
            {name}
            {maker ? <span>by {maker}</span> : null}
          </p>
        </div>
      </div>
      <div className="read-bar">
        {colors.map(({ hex, share }) => (
          <span key={hex} style={{ background: hex, flexGrow: share }} />
        ))}
      </div>
      <ul className="read-colors">
        {colors.slice(0, 4).map(({ hex, share }) => (
          <li key={hex}>
            {hex}
            <span>{share}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
