/** Whether a text is a filter to the core: white space alone, by Unicode, is none. */
export const holdsWords = (text: string): boolean => /\P{White_Space}/u.test(text);
