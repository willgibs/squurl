import { cleanUntrustedText } from "@squurl/ui";
import { plural } from "./messages.ts";

/** What came in by hand and was not taken, since only a newer Squurl opens it. */
export interface NewerFiles {
  names: readonly string[];
  /** Something else came with them and was saved. */
  others: boolean;
}

/** Its name without the endings it was given: "Smart ring.squurl.zip" is "Smart ring". */
const nameOf = (file: string): string =>
  cleanUntrustedText(file.replace(/(\.squurl)?(\.zip)?$/i, "")) || "This file";

export function newerWords({ names, others }: NewerFiles): { title: string; text: string } {
  const [first = "", ...more] = names;
  const name = nameOf(first);
  const one = name === "This file" ? name : `“${name}”`;
  return {
    title:
      more.length > 0
        ? `${plural(names.length, "collection")} were made by a newer Squurl`
        : `${one} was made by a newer Squurl`,
    text: `Update Squurl to open ${more.length > 0 ? "them" : "it"}.${
      others ? "" : " Nothing was added to your library."
    }`,
  };
}
