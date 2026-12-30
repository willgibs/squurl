/**
 * Tells when the colors of the page may be others: the Mac changed between Light and Dark, or a person
 * asked for more contrast or no longer does, or the root was given a scheme. Styles follow by
 * themselves; this is for what is drawn from them. Returns what ends it.
 */
export function onColors(
  tell: () => void,
  root: HTMLElement = document.documentElement,
): () => void {
  const given = new MutationObserver(tell);
  given.observe(root, { attributeFilter: ["data-scheme"] });
  const asked = ["(prefers-color-scheme: dark)", "(prefers-contrast: more)"].map((query) =>
    window.matchMedia(query),
  );
  for (const query of asked) query.addEventListener("change", tell);
  return () => {
    given.disconnect();
    for (const query of asked) query.removeEventListener("change", tell);
  };
}
