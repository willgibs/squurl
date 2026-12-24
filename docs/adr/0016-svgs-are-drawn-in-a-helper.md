# 0016. SVGs are drawn in a helper process

Status: accepted (24 December 2026).

## Context

An SVG is a program for a drawing. As a picture in a page it runs no script and reaches nothing on the network; that part WebKit holds. What it does not hold is cost. Two kilobytes of filters keep a processor busy for hours, and a group that uses itself twice, thirty times over, asks for more memory than any Mac has. The library's window used to draw a saved SVG from its original, so opening the library was enough.

Drawing it first in a hidden view of the app, on trial, does not help. WebKit does the heavy part of the drawing in its process for the graphics card, and all views of a program share one. In a trial with 60 filters the page's own process used 0.05 s of a processor and the shared one 6 s. It went on for seconds after the view was gone, the next sound logo waited four seconds and was called too slow, and then WebKit replaced the shared process, the window's too. Nor does a passed trial say much: a filter's cost grows with the zoom.

NSImage draws SVGs without WebKit, but 16 of 52 ordinary ones come out wrong (CSS variables black, shadows and blend modes gone).

## Decision

**No view of Squurl's is ever given a saved SVG.** The shell refuses its original, whoever asks, and never sends a file under that type. What is shown are previews, and in the focused view what is on screen, drawn anew at the screen's own pixels, as for a PDF's page (`page.1.…`, BRIDGE.md). The file is still handed on whole: to Finder, Quick Look, another app, a drag.

**A helper draws it, with WebKit.** It is `squurl` once more, started with a word of its own beside the one that reads PDFs (0015), and shares that one's line, its start and its end. It draws in a web view of no window. The page around the SVG has two addresses, itself and the file, a policy that allows nothing else, and page script switched off. The program is never seen: no Dock icon, no menu bar, no window. Every other call of `squurl` is started with WebKit linked as well, which costs it 0.1 ms. No command, tool or message leads to its word, and typed by hand it ends at once, since it talks only over a socket it was given. It does not ask who started it: a program of the same person that hands it bytes gets a drawing of what it had already, and no file and no library.

**Everything ends with it.** The processes WebKit starts belong to the helper alone, and macOS ends them when it ends, also in the middle of their work (measured: within 10 ms). So there is nothing to find and stop, and no way to stop the wrong one.

**It has 1 GB, ten seconds and 20 MB of file.** The first try has four seconds, so that harmful ones cost the others that wait no more than that each: an ordinary SVG takes a tenth of a second, and three on a Mac with ten times too much to do. It adds up its own memory and that of WebKit's processes every 5 ms and ends itself past the limit, or when Squurl is gone. Which processes those are WebKit says under two names it does not promise to keep, `_webProcessIdentifier` and `_gpuProcessIdentifier`. Where one is missing nothing can be measured, and an SVG has three seconds instead.

**A busy Mac writes nothing off.** Time counts against an SVG only when the helper and WebKit's processes had a processor for half of it. And no helper judges a file after it has drawn others: what goes wrong is tried once more by a fresh one, after all others that wait, with all ten seconds, so that one bad file holds up nobody for longer than its first try. A hundred sound SVGs share one helper; each has a view and a page process of its own.

**What was given up on is remembered** by the job that failed, as for any file that cannot be read, for as long as the file holds the same bytes. It is not tried at the next start. The person who opens it has it tried once more in each run. What failed for a passing reason (no helper, a busy Mac) is tried again at the next start, once, after all that is saved in that run: waiting at a start is what says that it was tried before, so there is nothing to count and nothing to keep. PDFs go by the same rule.

**SVGs have workers of their own,** three that do nothing else, so no picture and no PDF ever waits behind one. The helper still draws one at a time; while it does, the previews of the one before are made.

**One appearance.** An SVG can look different in Dark. The helper always draws it as in Light, on the tile the core chose for it, so that the card, the opened picture and what an agent sees are the same.

**A moving SVG stands still.** It is shown at the moment there is most to see, the latest of four in its first two and a half seconds: many begin with nothing and draw themselves. Opened it is its largest preview, not drawn anew, since parts drawn one after the other would each show another moment.

## Not proven

- macOS 27: whether both names are still there, and whether WebKit's processes still end with the program. `SVGTests` and smoke say so, and it is on the list for a release.
- An on-screen window next to a harmful SVG was not looked at before the change; the shared process being replaced was.

## Consequences

- An SVG has a size, a color, a palette and previews like any picture, for every client. One that names no size is drawn 512 long, and that is its size.
- Opened it fills the stage, as a PDF's page does, and goes out to its own size (100 percent), which for an icon is smaller.
- A saved SVG that is broken, empty, too heavy or over 20 MB stands as the file it is, and says that it cannot be drawn.
- The helper stands behind no wall of ours: `sandbox-exec` would keep it from WebKit's processes. The one that reads the file has macOS's own.
- SVGs from earlier versions are drawn once, a few seconds after the first start.
