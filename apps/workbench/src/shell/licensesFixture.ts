// The libraries a story's host answers for `shell.licenses`: invented names, the standard short
// license texts written out for the pictures. The list is the shape of the app's own file.
import type { LicensePackage } from "@squurl/app";

const MIT = `MIT License

Copyright (c) the authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.`;

const ISC = `ISC License

Copyright (c) the authors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS.`;

const APACHE = `Apache License
Version 2.0, January 2004
http://www.apache.org/licenses/

Licensed under the Apache License, Version 2.0 (the "License"); you may not use
this file except in compliance with the License. You may obtain a copy of the
License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed
under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied.`;

const TEXTS: Record<string, string> = { MIT, ISC, "Apache-2.0": APACHE };
const LIBS: [string, string, string][] = [
  ["lattice-ui", "4.0.2", "MIT"],
  ["pixel-weave", "2.3.1", "MIT"],
  ["stitch-state", "5.0.0", "MIT"],
  ["glyph-layout", "1.8.4", "Apache-2.0"],
  ["quill-parse", "9.2.0", "ISC"],
  ["tide-motion", "11.1.3", "MIT"],
  ["orbit-dates", "3.4.0", "MIT"],
  ["lumen-icons", "0.9.6", "ISC"],
  ["knot-schema", "4.1.1", "MIT"],
  ["ripple-store", "2.0.8", "Apache-2.0"],
  ["fathom-search", "1.2.0", "MIT"],
  ["hatch-diff", "6.0.2", "ISC"],
  ["prism-color", "2.7.5", "MIT"],
  ["mosaic-grid", "3.3.3", "MIT"],
  ["ember-focus", "1.0.9", "MIT"],
  ["thread-queue", "4.4.0", "Apache-2.0"],
  ["vellum-text", "0.5.1", "ISC"],
];

/** Seventeen libraries, as the app's own file lists today. */
export const LICENSES: LicensePackage[] = LIBS.map(([name, version, license]) => ({
  name,
  version,
  license,
  text: TEXTS[license] as string,
}));

/** A license of 400 lines, and a name too long for its row. */
export const LONG_LICENSES: LicensePackage[] = [
  {
    name: "an-open-source-library-with-a-very-long-package-name-that-cannot-fit-in-its-row",
    version: "12.0.0-beta.17",
    license: "MIT",
    text: Array.from(
      { length: 400 },
      (_, i) => `${i + 1}. ${MIT.split("\n")[(i % 12) + 4] ?? ""}`,
    ).join("\n"),
  },
  ...LICENSES.slice(0, 3),
];
