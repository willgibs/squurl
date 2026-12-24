// What typed words ask for in the panel over another app. There are no chips to choose here and
// Return copies, so the window's typed forms (`tag:`, `in:`, `kind:`, `added:`, `color:`,
// `untagged`) are read as they stand, wherever they stand, and the words around them are searched.
import type { RGB24 } from "@squurl/api/types";
import {
  addCondition,
  type Catalog,
  type Choice,
  COLOR_WORDS,
  type Condition,
  choices,
  colorBegun,
  FORM_TEXT,
  type Form,
  parseColor,
} from "@squurl/data";

export interface Asked {
  /** What the core's text filter gets; empty for none. */
  words: string;
  conditions: readonly Condition[];
  /** What each condition was read as, for the field's end. */
  read: readonly Choice[];
  /**
   * A color said in plain words ("green packaging", "#2f7d4f"): its pictures follow what the words
   * themselves find, `words` being then what is left without it.
   */
  color: { color: RGB24; name: string; words: string } | null;
}

const AT_WORD = /(^|\s)(?=\S)/g;

interface Found {
  form: Form;
  /** Where the form starts, and where its value does. */
  at: number;
  value: number;
}

/** Every form in the text, in order; a form counts only at the start of a word. */
function forms(text: string): Found[] {
  const lower = text.toLowerCase();
  const found: Found[] = [];
  for (const m of lower.matchAll(AT_WORD)) {
    const at = m.index + m[0].length;
    for (const [form, typed] of Object.entries(FORM_TEXT) as [Form, string][]) {
      if (!lower.startsWith(typed, at)) continue;
      const value = at + typed.length;
      if (form === "untagged" && /\S/.test(lower[value] ?? "")) continue;
      found.push({ form, at, value });
      break;
    }
  }
  return found;
}

/**
 * The value at the start of `rest`: the longest run of its words that names something exactly, so
 * "color:teal box" is teal and "box"; else the first choice for all of it, which is how a name is
 * found before it is written out. Null when neither names anything.
 */
function namedBy(
  form: Form,
  rest: string,
  catalog: Catalog,
): { choice: Choice; end: number } | null {
  const ends = [...rest.matchAll(/\S+/g)].map((m) => m.index + m[0].length);
  for (const end of ends.reverse()) {
    const value = rest.slice(0, end).trim();
    const exact = choices({ form, value, start: 0 }, catalog).find(
      (c) =>
        c.name.toLowerCase() === value.toLowerCase() ||
        (c.condition.type === "color" && parseColor(value) === c.condition.color),
    );
    if (exact) return { choice: exact, end };
  }
  if (!rest.trim()) return null;
  const first = choices({ form, value: rest, start: 0 }, catalog)[0];
  return first ? { choice: first, end: rest.length } : null;
}

/** A color in plain words: six hex digits after "#", or one of the words `color:` knows. */
function plainColor(words: string): Asked["color"] {
  for (const m of words.matchAll(/\S+/g)) {
    const word = m[0].toLowerCase();
    const color = /^#[0-9a-f]{6}$/.test(word)
      ? parseColor(word)
      : (COLOR_WORDS.find(([w]) => w === word)?.[1] ?? null);
    if (color === null) continue;
    const left = `${words.slice(0, m.index)} ${words.slice(m.index + m[0].length)}`;
    const name = word.startsWith("#")
      ? word.slice(1).toUpperCase()
      : word.charAt(0).toUpperCase() + word.slice(1);
    return { color, name, words: left.replace(/\s+/g, " ").trim() };
  }
  return null;
}

export function readWords(text: string, catalog: Catalog): Asked {
  const found = forms(text);
  let words = text.slice(0, found[0]?.at ?? text.length);
  let conditions: readonly Condition[] = [];
  const read: Choice[] = [];
  for (const [i, { form, at, value }] of found.entries()) {
    const end = found[i + 1]?.at ?? text.length;
    const rest = text.slice(value, end);
    if (form === "untagged") {
      const choice = choices({ form, value: "", start: 0 }, catalog)[0];
      if (choice) {
        conditions = addCondition(conditions, choice.condition);
        read.push(choice);
      }
      words += ` ${rest}`;
      continue;
    }
    const known = namedBy(form, rest, catalog);
    if (known) {
      conditions = addCondition(conditions, known.choice.condition);
      read.push(known.choice);
      words += ` ${rest.slice(known.end)}`;
    } else if (rest.trim() && !colorBegun({ form, value: rest, start: 0 })) {
      // Names nothing: words, as in the window.
      words += ` ${text.slice(at, end)}`;
    }
  }
  words = words.replace(/\s+/g, " ").trim();
  const color = conditions.some((c) => c.type === "color") ? null : plainColor(words);
  return { words, conditions, read, color };
}
