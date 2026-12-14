/**
 * A license file as the page shows it. The files are broken at about 80 columns and the page is
 * narrower, so every line would wrap again and leave a short second line. The lines of a
 * paragraph are joined with one space instead. A break is kept at a blank line (as one blank
 * line), before a line that, after its indent, begins with a list mark (`-`, `*`, `(a)`, `1.`),
 * and before a line that begins a copyright notice: the word Copyright in any case, a space, then
 * `(c)`, ©, a digit or `[`. Any other line that begins with the word ("COPYRIGHT HOLDERS BE
 * LIABLE…", "copyright notice and this…") is mid-sentence and joins. All leading indent is removed.
 */
const LIST_MARK = /^(?:[-*]|\([\p{L}\p{N}]{1,4}\)|\d{1,3}\.)(?=\s|$)/u;
const NOTICE = /^copyright (?:\(c\)|©|\d|\[)/iu;

export function reflowLicense(text: string): string {
  const out: string[] = [];
  let blank = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (line === "") {
      blank = out.length > 0;
      continue;
    }
    const last = out.length - 1;
    if (blank) {
      out.push("", line);
    } else if (last < 0 || LIST_MARK.test(line) || NOTICE.test(line)) {
      out.push(line);
    } else {
      out[last] = `${out[last]} ${line}`;
    }
    blank = false;
  }
  return out.join("\n");
}
