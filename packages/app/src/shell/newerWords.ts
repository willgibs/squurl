import { cleanUntrustedText } from "@squurl/ui";
import { plural } from "./messages.ts";

/** Collections saved as files that came in by hand and were not taken: the window opens none. */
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
        ? `${plural(names.length, "collection")} were not opened`
        : `${one} was not opened`,
    text: `Squurl’s window cannot open ${
      more.length > 0 ? "collections saved as files" : "a collection saved as a file"
    }.${others ? "" : " Nothing was added to your library."}`,
  };
}
