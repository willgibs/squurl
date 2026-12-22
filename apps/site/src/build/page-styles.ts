// The styles of a page that shows parts of the app. The site allows no style attributes, and a page
// has little room for styles, so here
//
// - what an element says of its own looks (`style="…"`) becomes a class with a rule of its own;
// - of the app's stylesheet only the rules stay that can match something on the page.

import { type AttributeSelector, parse, type Selector, stringify } from "css-what";
import postcss, { type AtRule, type ChildNode, type Container } from "postcss";

const TAG = /<[a-z][\w-]*(?:\s+[^\s=>/]+(?:="[^"]*")?)*\s*\/?>/gi;
const plainText = (s: string) =>
  s.replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&");

/** `html` without style attributes, and the rules that say the same. */
export function styleClasses(html: string): { html: string; css: string } {
  const classes = new Map<string, string>();
  const out = html.replace(TAG, (tag) => {
    const style = /\sstyle="([^"]*)"/.exec(tag);
    if (!style) return tag;
    const bare = tag.replace(style[0], "");
    // A property set to nothing, as the app takes one back, says nothing.
    const says = plainText(style[1] as string)
      .split(";")
      .map((d) => d.trim())
      .filter((d) => /:\s*\S/.test(d))
      .join(";");
    if (!says) return bare;
    const name = classes.get(says) ?? `_${classes.size.toString(36)}`;
    classes.set(says, name);
    return /\sclass="/.test(bare)
      ? bare.replace(/\sclass="/, `$&${name} `)
      : bare.replace(/^<[\w-]+/, `$& class="${name}"`);
  });
  const css = [...classes].map(([says, name]) => `.${name}{${says}}`).join("\n");
  return { html: out, css };
}

/** Every name in a page a selector can ask for. */
interface Names {
  classes: Set<string>;
  attributes: Set<string>;
  tags: Set<string>;
}

function namesIn(html: string): Names {
  const names: Names = { classes: new Set(), attributes: new Set(), tags: new Set() };
  for (const [tag] of html.matchAll(TAG)) {
    names.tags.add((/^<([\w-]+)/.exec(tag)?.[1] ?? "").toLowerCase());
    for (const [, name = "", value = ""] of tag.matchAll(/\s([^\s=>/]+)(?:="([^"]*)")?/g)) {
      names.attributes.add(name.toLowerCase());
      if (name === "class") for (const c of value.split(/\s+/)) names.classes.add(c);
    }
  }
  return names;
}

/** What `keepUsed` is told a script on the page adds later. */
export const BY_SCRIPT = ["data-near", "data-moves", "data-lifted", "data-pointer"];

/**
 * The rules of `css` that can match on a page of `html`: those with every class, attribute and tag
 * they name on it. Rules without a class (the tokens, the page's own resets) are left out: a part
 * of the app brings none of its own.
 */
export function keepUsed(css: string, html: string): string {
  const { classes, attributes, tags } = namesIn(html);
  for (const name of BY_SCRIPT) attributes.add(name);
  const can = (part: Selector): boolean => {
    switch (part.type) {
      case "attribute":
        if (part.name === "class") return classes.has((part as AttributeSelector).value);
        return part.name === "data-scheme" || attributes.has(part.name.toLowerCase());
      case "tag":
        return tags.has(part.name.toLowerCase()) || part.name === "html";
      case "pseudo":
        // What it must not be asks for nothing to be there.
        if (part.name === "not" || !Array.isArray(part.data)) return true;
        return part.data.some((inner) => inner.every(can));
      default:
        return true;
    }
  };
  const named = (parts: Selector[]): boolean =>
    parts.some(
      (p) =>
        (p.type === "attribute" && p.name === "class") ||
        (p.type === "pseudo" && Array.isArray(p.data) && p.data.some(named)),
    );
  const root = postcss.parse(css);
  root.walkComments((comment) => void comment.remove());
  root.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && /keyframes$/.test((rule.parent as AtRule).name)) return;
    const kept = parse(rule.selector).filter((s) => named(s) && s.every(can));
    if (kept.length === 0) rule.remove();
    else rule.selector = kept.map((s) => stringify([s])).join(",");
  });
  emptyGone(root);
  // An animation nothing plays any more.
  const rest = root.toString();
  root.walkAtRules(/keyframes$/, (rule) => {
    const uses = rest.match(new RegExp(`(?<![\\w-])${rule.params}(?![\\w-])`, "g"))?.length ?? 0;
    if (uses < 2) rule.remove();
  });
  return root.toString();
}

function emptyGone(inside: Container<ChildNode>): void {
  inside.each((node) => {
    if (node.type !== "atrule" || !node.nodes) return;
    emptyGone(node as Container<ChildNode>);
    if (node.nodes.length === 0) node.remove();
  });
}
