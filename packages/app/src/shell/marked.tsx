import type { ReactNode } from "react";

/** The shown name with the typed text in bold where it first appears (round 10). */
export function marked(name: string, typed: string): ReactNode {
  const t = typed.trim().toLowerCase();
  const at = t ? name.toLowerCase().indexOf(t) : -1;
  if (at < 0) return name;
  return (
    <>
      {name.slice(0, at)}
      <b>{name.slice(at, at + t.length)}</b>
      {name.slice(at + t.length)}
    </>
  );
}
