// The third thing this extension runs in a page, and only while a person's press on one of its saves
// or on Choose Pictures… is being answered (scripting.ts). It reads what the page states, for
// machines, about who made it and its pictures: its JSON-LD, the creators it marks beside a picture
// (`itemprop`), and its `author`. It changes nothing and reads no other text and no field. What the
// answer means is decided outside the page (maker.ts), where it counts as somebody else's text.

/** A picture or a figure that has a creator marked in it. */
export interface Beside {
  /** What addresses here are relative to. */
  base: string;
  /** Every address in it that a picture could have. */
  shows: string[];
  sets: string[];
  by: string[];
}

export interface SaidPage {
  /** The page's `application/ld+json`, each whole. */
  ld: string[];
  beside: Beside[];
  /** The authors marked in its only article, then the page's own `author`. */
  authors: string[];
  author: string[];
}

/**
 * Runs in the page's top frame, in the extension's own world, and is sent there as its own text: it
 * may use nothing from outside itself. `most` is how many marked names are looked at, `room` how many
 * characters of JSON-LD.
 */
export function makersInPage(most: number, room: number): SaidPage {
  const LONGEST = 16_384;
  const all = (from: ParentNode, selector: string) =>
    [...from.querySelectorAll(selector)].slice(0, most);
  const text = (raw: string | null) => (raw !== null && raw.length <= LONGEST ? raw : "");
  const isKind = (el: Element, kinds: RegExp) =>
    text(el.getAttribute("itemtype"))
      .split(/\s+/)
      .some((type) => kinds.test(type));
  const PICTURES = /^https?:\/\/schema\.org\/(?:ImageObject|VideoObject|VisualArtwork)$/i;
  const ARTICLES = /^https?:\/\/schema\.org\/(?:\w*Article|BlogPosting)$/i;

  /** The name in something marked as a person: what is marked as the name in it, else its words. */
  const names = (el: Element): string[] => {
    const marked = all(el, '[itemprop~="name"]');
    return (marked.length > 0 ? marked : [el]).map(
      (one) => one.getAttribute("content") ?? (one.textContent ?? "").slice(0, 1000),
    );
  };
  /** What a property is said of. */
  const thingOf = (el: Element) => el.parentElement?.closest("[itemscope]") ?? null;

  const ld: string[] = [];
  let left = room;
  for (const script of all(document, 'script[type="application/ld+json" i]')) {
    const said = script.textContent ?? "";
    // Part of it could not be read.
    if (said.length > left) continue;
    left -= said.length;
    ld.push(said);
  }

  const beside = new Map<Element, Beside>();
  for (const creator of all(document, '[itemprop~="creator"]')) {
    const thing = thingOf(creator);
    const figure = creator.closest("figure");
    const own = thing !== null && isKind(thing, PICTURES) ? thing : figure;
    // The creator of something else that is shown inside the figure.
    if (own === null || (own === figure && thing !== null && thing !== own && own.contains(thing)))
      continue;
    let there = beside.get(own);
    if (there === undefined) {
      const shown = all(own, 'img, video, source, [itemprop~="contentUrl"], [itemprop~="image"]');
      const from = (...attributes: string[]) =>
        [own, ...shown]
          .flatMap((el) => attributes.map((name) => text(el.getAttribute(name))))
          .filter((found) => found !== "");
      const now = shown.map((el) => ("currentSrc" in el ? text(String(el.currentSrc)) : ""));
      there = {
        base: text(own.baseURI),
        shows: [...now, ...from("src", "data-src", "href", "content")].filter((a) => a !== ""),
        sets: from("srcset", "data-srcset"),
        by: [],
      };
      beside.set(own, there);
    }
    there.by.push(...names(creator));
  }

  const articles = all(document, "[itemscope]").filter((el) => isKind(el, ARTICLES));
  const authors = articles.length === 1 ? all(document, '[itemprop~="author"]') : [];
  return {
    ld,
    beside: [...beside.values()],
    authors: authors.filter((el) => thingOf(el) === articles[0]).flatMap(names),
    author: all(document, 'meta[name="author" i]').map((el) => text(el.getAttribute("content"))),
  };
}
