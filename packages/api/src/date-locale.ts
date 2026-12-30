// How a date is written wherever a person reads one: in English, as every other word is, in the order,
// by the clock and in the week they know. The locale of a browser alone would put "Freitag" or a year
// of another calendar in the middle of an English sentence.

/** The English that writes a date in each order; the first part a person writes names it. */
const ENGLISH: Partial<Record<string, string>> = { month: "en-US", day: "en-GB", year: "en-CA" };
const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The first day of a locale's week, 0 for Sunday (Sunday when the engine cannot say). */
export function weekStart(locale: string): number {
  const said = WEEK.indexOf(/-u-.*\bfw-(\w{3})/.exec(locale)?.[1] ?? "");
  if (said >= 0) return said;
  try {
    const known = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    return ((known.getWeekInfo?.() ?? known.weekInfo)?.firstDay ?? 0) % 7;
  } catch {
    return 0;
  }
}

/** The English for people of a locale; without one, the browser's own. */
export function englishFor(locale?: string): string {
  const own = new Intl.DateTimeFormat(locale, {
    calendar: "gregory",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
  });
  const first = own.formatToParts(0).find((p) => ENGLISH[p.type]);
  const { hourCycle, locale: name } = own.resolvedOptions();
  const clock = hourCycle?.startsWith("h1") ? "h12" : "h23";
  const week = WEEK[weekStart(name)];
  return `${ENGLISH[first?.type ?? "month"]}-u-ca-gregory-fw-${week}-hc-${clock}-nu-latn`;
}

let browsers: string | undefined;

/**
 * The locale to write a date in. The Mac app says it on the page's root, by what is chosen in System
 * Settings (ShellWebView.swift), which WebKit does not tell a page.
 */
export function dateLocale(): string {
  const { document } = globalThis as {
    document?: { documentElement?: { dataset?: Record<string, string | undefined> } };
  };
  const told = document?.documentElement?.dataset?.["dates"];
  if (told) return told;
  browsers ??= englishFor();
  return browsers;
}
