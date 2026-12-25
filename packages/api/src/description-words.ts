// What a description keeps of the text it is written with, by one rule for both cores (README,
// "Descriptions"); conformance/description-pairs.json holds the two equal.
import { removeInvisible } from "./invisible.ts";

const SPACES = /\p{White_Space}+/gu;

/** One line: white space of any kind is one space, and what nobody can see is gone. */
export function descriptionWords(text: string): string {
  return removeInvisible(text.replace(SPACES, " ")).replace(SPACES, " ").trim();
}

const ADDRESSES = [
  // A web address, with its scheme or without.
  /:\/\//u,
  /(?:^|[^\p{L}\p{N}])www\./iu,
  // One without either, by what follows its name: example.com/a, example.com?a, example.com:80.
  /[\p{L}\p{N}]\.\p{L}{2,}(?:[/?#]\S|:[0-9])/u,
  // A mail address.
  /[^\s@]@[^\s@]+\.[^\s@]/u,
];

/** Whether a text holds a web or mail address, which no agent may leave in a description. */
export function holdsAddress(text: string): boolean {
  return ADDRESSES.some((address) => address.test(text));
}
