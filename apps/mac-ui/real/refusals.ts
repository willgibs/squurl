/**
 * Runs in the page before anything of its own. WebKit refuses a number that is none with "The provided
 * value is non-finite" and no word of what was asked, and the built page's names are short ones. Here
 * such an error also says which call it was, on what, and with what. Nothing else changes: it is
 * thrown on as it was, so a walk fails on it only where the page did not catch it.
 */
export function sayWhatWasRefused(): void {
  const said = (value: unknown) => {
    const seen = JSON.stringify(value, (_, it) =>
      typeof it === "number" && !Number.isFinite(it) ? String(it) : it,
    );
    return seen?.slice(0, 1500);
  };
  const named = (it: unknown) =>
    it instanceof Element ? (it.cloneNode() as Element).outerHTML.slice(0, 300) : String(it);
  /** The same function, but for what its errors say. */
  const telling = <F extends (...given: never[]) => unknown>(name: string, own: F): F =>
    function (this: unknown, ...given: never[]) {
      try {
        return own.apply(this, given);
      } catch (error) {
        if (error instanceof TypeError)
          error.message += ` (${name} on ${named(this)}, given ${said(given)})`;
        throw error;
      }
    } as F;

  // Whatever takes a plain number and is called by us.
  const calls: [owner: object, names: string[]][] = [
    [Element.prototype, ["animate"]],
    [AnimationEffect.prototype, ["updateTiming"]],
    [Animation.prototype, ["currentTime", "startTime", "playbackRate"]],
    [Document.prototype, ["elementFromPoint", "elementsFromPoint"]],
    [HTMLMediaElement.prototype, ["currentTime", "playbackRate", "volume", "fastSeek"]],
  ];
  for (const [owner, names] of calls)
    for (const name of names) {
      const own = Object.getOwnPropertyDescriptor(owner, name);
      if (own?.set) own.set = telling(name, own.set);
      else if (own?.value) own.value = telling(name, own.value);
      else continue; // Not in this browser.
      Object.defineProperty(owner, name, own);
    }
}
