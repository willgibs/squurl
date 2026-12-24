import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// A saved PDF is a file from a stranger, and macOS can be made to crash, to take memory without end
// or never to finish by one. So only a helper opens them, a process of its own (docs/adr/0015): the
// module SquurlPDF, which `squurl` alone links. This holds everything else to that.

const NATIVE = fileURLToPath(new URL("../native/", import.meta.url));

/** The Swift files of the app and its libraries, by their path under native/. */
const files = ["Sources", "App/Sources"].flatMap((root) =>
  readdirSync(join(NATIVE, root), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".swift"))
    .map((file) => `${root}/${file}`),
);

/** A file's code without its comments. */
function code(file: string) {
  return readFileSync(join(NATIVE, file), "utf8").replace(/^\s*\/\/.*$/gm, "");
}

/** The files, outside `but`, whose code says any of this. */
function sayers(what: RegExp, but: (file: string) => boolean = () => false) {
  return files.filter((file) => !but(file) && what.test(code(file)));
}

const isHelper = (file: string) => file.startsWith("Sources/SquurlPDF/");

describe("who draws an SVG", () => {
  // A view of the app's that is given one draws it in a process every other view shares
  // (docs/adr/0016). A new sayer of the type is named here with why it draws nothing.
  it("is the helper alone", () => {
    expect(sayers(/image\/svg\+xml/).sort()).toEqual([
      // Tells the type of a saved file; decodes nothing.
      "Sources/SquurlIngest/IngestPipeline.swift",
      "Sources/SquurlPDF/SVGDrawer.swift",
      // The interface's own files, which come with the app.
      "Sources/SquurlShell/Schemes/SchemePaths.swift",
      // Smoke's, which adds some.
      "Sources/SquurlShellChecks/Smoke/ServiceSmoke.swift",
      "Sources/SquurlShellChecks/Smoke/ShellSmoke+SVG.swift",
      // Which saves are SVGs.
      "Sources/SquurlStore/LibraryStore+Ingest.swift",
    ]);
  });
});

describe("who opens a PDF", () => {
  it("finds the helper's own code", () => {
    expect(files.filter(isHelper).length).toBeGreaterThan(0);
    expect(sayers(/\bPDFDocument\b/)).toEqual(["Sources/SquurlPDF/PDFFile.swift"]);
  });

  it("is the helper alone, by any of the ways macOS has", () => {
    const ways =
      /\bPDFKit\b|\bPDF(?:Document|View|Page|ThumbnailView)\b|\bCGPDF(?:Document|Page|Scanner|ContentStream)\b|\bdrawPDFPage\b|\bNSPDFImageRep\b|\bQLThumbnail|\bQuickLookThumbnailing\b/;
    expect(sayers(ways, isHelper)).toEqual([]);
  });

  // Quartz brings PDFKit along. It is there for the Quick Look panel, which draws a file in a
  // process of macOS's own.
  it("comes to the app with Quick Look, and is not used", () => {
    expect(sayers(/\bimport Quartz\b/).sort()).toEqual([
      "Sources/SquurlShell/Native/NativeCommands.swift",
      "Sources/SquurlShell/Window/ShellWebView.swift",
    ]);
  });

  it("is linked by the command line tool alone", () => {
    expect(sayers(/^\s*(?:@\w+ |\w+ )*import SquurlPDF\b/m)).toEqual([
      "Sources/squurl/Squurl.swift",
    ]);
    const manifest = readFileSync(join(NATIVE, "Package.swift"), "utf8").replace(
      /^\s*\/\/.*$/gm,
      "",
    );
    const targets = manifest.split(/(?=\.(?:target|testTarget|executableTarget|library)\()/);
    const linking = targets
      .filter((target) => target.includes('"SquurlPDF"'))
      .map((target) => target.match(/name: "([\w-]+)"/)?.[1]);
    expect(linking).toEqual(["SquurlPDF", "squurl"]);
  });

  // ImageIO and NSImage open PDFs as well, whatever a file is called. A file that reads pictures is
  // named here with why no saved PDF can come to it.
  it("is not whoever reads pictures", () => {
    const pictures =
      /\bCGImageSourceCreate(?:WithURL|WithData|WithDataProvider|Incremental)\b|\bNSImage\((?:contentsOf|byReferencing|data:|pasteboard)|\bCIImage\((?:contentsOf|data:)/;
    expect(sayers(pictures).sort()).toEqual([
      // Refuses them, by the first bytes and by ImageIO's own word for the type; the bytes of a
      // link's picture are of a list of types without PDF.
      "Sources/SquurlIngest/MediaProbe.swift",
      // Refuses them as well, for it reads the originals of pictures.
      "Sources/SquurlIntelligence/ImageInput.swift",
      // The thumbnails Squurl made itself.
      "Sources/SquurlMCP/Preview.swift",
      "Sources/SquurlShell/Native/BoardPictureCommands.swift",
      "Sources/SquurlShell/Native/NativeCommands.swift",
      "Sources/SquurlShellChecks/Pictures/ShellPicturesSheets.swift",
      // A check, no part of the app: the JPEG it drew itself, and those cut by their first bytes out
      // of the PDF that Squurl has just written.
      "Sources/SquurlShellChecks/Smoke/ShellSmoke+BoardPDF.swift",
      "Sources/SquurlShellChecks/Smoke/ShellSmoke+BoardPicture.swift",
    ]);
  });
});
