import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reflowLicense } from "./licenseText.ts";

const MIT = `MIT License

Copyright (c) the authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction.

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.`;

describe("reflowLicense", () => {
  it("joins the lines of a paragraph and keeps one blank line between paragraphs", () => {
    expect(reflowLicense(MIT)).toBe(
      [
        "MIT License",
        "",
        "Copyright (c) the authors",
        "",
        'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction.',
        "",
        "The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.",
      ].join("\n"),
    );
  });

  it("keeps the breaks before numbered clauses, whose later lines are indented (BSD-3-Clause)", () => {
    const bsd = `Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer.`;
    expect(reflowLicense(bsd)).toBe(
      [
        "Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:",
        "",
        "1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.",
        "",
        "2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer.",
      ].join("\n"),
    );
  });

  it("takes all indent away and keeps the marks of an Apache-2.0 excerpt apart", () => {
    const apache = `                                 Apache License
                           Version 2.0, January 2004

   1. Definitions.

      "License" shall mean the terms and conditions for use,
      reproduction, and distribution.

   4. Redistribution. You may reproduce and distribute copies of the
      Work, provided that You meet the following conditions:

      (a) You must give any other recipients of the Work a copy of
          this License; and

      (b) You must cause any modified files to carry prominent
          notices.`;
    expect(reflowLicense(apache)).toBe(
      [
        "Apache License Version 2.0, January 2004",
        "",
        "1. Definitions.",
        "",
        '"License" shall mean the terms and conditions for use, reproduction, and distribution.',
        "",
        "4. Redistribution. You may reproduce and distribute copies of the Work, provided that You meet the following conditions:",
        "",
        "(a) You must give any other recipients of the Work a copy of this License; and",
        "",
        "(b) You must cause any modified files to carry prominent notices.",
      ].join("\n"),
    );
  });

  it("keeps a break before a list mark; a line that only begins with the word joins", () => {
    expect(
      reflowLicense("Terms:\n- one\n  more of one\n* two\n(a) three\n© 2026 A\nCOPYRIGHT B"),
    ).toBe("Terms:\n- one more of one\n* two\n(a) three © 2026 A COPYRIGHT B");
  });

  it("keeps a break before a copyright notice without a blank line", () => {
    expect(
      reflowLicense(
        "Terms.\nCopyright (c) 2026 A\nCOPYRIGHT (C) B\ncopyright © C\nCopyright 2026 D\nCopyright [yyyy] E",
      ),
    ).toBe(
      "Terms.\nCopyright (c) 2026 A\nCOPYRIGHT (C) B\ncopyright © C\nCopyright 2026 D\nCopyright [yyyy] E",
    );
  });

  it("on the shipped notices, breaks only before notices, never mid-sentence", () => {
    // THIRD-PARTY-NOTICES.json, lines after trimming: 36 begin with "copyright" or ©, the rule
    // before 14 December kept a break before all 36; 28 are notices and keep it, and the 8 below
    // are mid-sentence and join their line.
    const notices = JSON.parse(
      readFileSync(new URL("../../../../THIRD-PARTY-NOTICES.json", import.meta.url), "utf8"),
    ) as { packages: { name: string; text: string }[] };
    const kept: string[] = [];
    const joined: string[] = [];
    for (const p of notices.packages) {
      const shown = reflowLicense(p.text).split("\n");
      const starts = (line: string) => shown.some((s) => s.startsWith(line));
      for (const line of p.text.split(/\r\n|\r|\n/).map((l) => l.trim())) {
        if (!/^(?:copyright\b|©)/iu.test(line)) continue;
        if (/^copyright (?:\(c\)|©|\d|\[)/iu.test(line)) {
          expect(starts(line), `${p.name}: ${line}`).toBe(true);
          kept.push(line);
        } else {
          expect(starts(line), `${p.name}: ${line}`).toBe(false);
          joined.push(`${p.name}: ${line}`);
        }
      }
    }
    expect(kept).toHaveLength(28);
    const HOLDERS =
      "COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER";
    expect(joined.sort()).toEqual(
      [
        `@floating-ui/core: ${HOLDERS}`,
        `@floating-ui/dom: ${HOLDERS}`,
        `@floating-ui/react-dom: ${HOLDERS}`,
        `@floating-ui/utils: ${HOLDERS}`,
        `Sparkle: ${HOLDERS}`,
        "lucide-react: copyright notice and this permission notice appear in all copies.",
        "swift-argument-parser: copyright notice that is included in or attached to the work",
        "swift-argument-parser: copyright license to reproduce, prepare Derivative Works of,",
      ].sort(),
    );
  });

  it("reads CRLF breaks like any others and collapses runs of blank lines", () => {
    expect(reflowLicense("one\r\ntwo\r\n\r\n\r\n\r\nthree\r\n")).toBe("one two\n\nthree");
  });

  it("reads lone CR breaks, tab indents, trailing spaces and lines of spaces like the rest", () => {
    expect(reflowLicense("\tone  \r\ttwo\t\r   \r\r three")).toBe("one two\n\nthree");
  });

  it("joins a number that is not a list mark and keeps a letter in parentheses apart", () => {
    expect(reflowLicense("a value of\n1.5 times\n(c) 2024 Someone")).toBe(
      "a value of 1.5 times\n(c) 2024 Someone",
    );
  });

  it("an empty text stays empty", () => {
    expect(reflowLicense("")).toBe("");
    expect(reflowLicense("\n  \n\n")).toBe("");
  });
});
