# 0015. PDFs are read in a helper process

Status: accepted (23 December 2026).

## Context

A saved PDF is a file from a stranger. PDFKit and Core Graphics fall over some (a page tree 100,000 levels deep, 20,000 filters on one stream), take memory without end over others (a few kilobytes that unpack to hundreds of megabytes of words), and never finish with a few. In the app's own process the first ends Squurl, and nothing inside a process can stop the second. Noting each opening on the disk, and setting a PDF aside after Squurl had died of it, limited that to one death. It did not prevent it.

## Decision

**Whatever opens a PDF runs in a process of its own:** counting pages, reading words, drawing pages and thumbnails. It is `squurl`, started by Squurl with a first word that no person types. The code is a module of its own, `SquurlPDF`, which `squurl` alone links, so nothing in the app can open one. ImageIO opens PDFs too, whatever they are called: whoever hands it a saved file looks at the first kilobyte before. `scripts/pdf-door.test.ts` holds the sources to it, and `just smoke` the built app.

**A plain child process, not an XPC service.** We tried both. An XPC service answers the program of the app whose bundle holds it. A tool in `Contents/Helpers` got no answer, nor did a program without an app, so `squurl rpc` and the tests would have had none. Extensions with "enhanced security" are bound to an app in the same way. `squurl` already lies beside everything that has a library open, and it is signed as the app is (0003).

**It gets one file and nothing else.** The file comes as an open descriptor, with a socket for questions and answers. The environment is empty. A helper reads one PDF, stays for the next question about it, and is ended 30 seconds after the last (5 in the background). A core has two at most, one for the pages a person waits for and one for the background. In a release build only the app has a core. Development hosts (`squurl rpc --library`, the tests) each have their own two.

**It is ended from both sides.** A thread in it looks at its own memory every 5 ms while it works, and ends it at 1 GB or when Squurl is gone. The heaviest sound page we made took 340 MB. Squurl ends it when an answer takes too long. A crash becomes a plain exit, so macOS writes no report and shows nothing. Two limits of macOS's own were tried and left. `RLIMIT_AS` counts address space, and sound scans came back empty. `taskpolicy -m` is exact, and is lost when the program it starts starts another.

**It stands behind a wall made by `sandbox-exec`.** It may read the system's files and the font folders. It may not read anything else, write, use the network, start a program or a service of macOS's, look at what other programs do, or reach the clipboard, the Dock and the windows. What is left: macOS has no rule against reading the arguments and the environment of the person's other programs, and the helper can learn where its own file lies. It has nobody to tell but Squurl. macOS marks the tool deprecated and points to the App Sandbox. That needs a signed program of its own with an entitlement, makes a folder in the person's Library, and would not be there for what `swift build` makes. The library call behind the tool is worse: its manual page in the macOS 27 SDK says that programs built with that SDK are killed for using its named profiles.

**Whether the wall stands is judged once, before any PDF is in hand,** by starting a helper that is given none and reads a small one of its own. It is said not to stand only when three such helpers failed over some seconds, each followed by one without a wall that did not. Without that, a macOS on which PDFKit falls over behind the wall would have every PDF set aside. How a helper ended that had a PDF is never asked, or a PDF could have the wall taken down. Where the wall does not stand, PDFs are still read in the helper, the log says so, and a test fails.

**What comes back is a stranger's word.** Every count, size and length is checked against what was asked, no answer is longer than the longest there can be, and room is made only for what has arrived. Words are cleaned again. The first page comes as bare pixels, for the thumbnails. The other pages come as JPEGs, which the app does not decode: it hands them to the web view as it hands over a saved JPEG, which is a stranger's too.

**A PDF that brings its helper down is remembered,** or it would do it at every launch. When it happens as the pages are counted, or counting them takes too long, the PDF is set aside: tried once more when a person opens it, then once on every other build of macOS, and never because a program asks. A bad page costs that page. A page that takes too much memory is drawn once more at half the size. Words are asked for page by page, so that the page at fault is known: it is passed over, and asked for once more, of a fresh helper, when all the others were read. The time such pages take is counted for the whole PDF. A page that brings its helper down counts for six seconds at least, and time in which the Mac gave the helper no processor for nothing. Past 60 seconds no more words are read, so a PDF that is made to do harm keeps a helper no longer than two questions without an answer do, and brings down eleven at most.

**What passes is no verdict.** A helper that is missing, starts too late or is stopped from outside, a library that does not answer and a file that is just being replaced say nothing of the PDF. Nothing is written down for them. For anything that is, two helpers in a row have to fail, the second a fresh one, and in between Squurl reads the file through itself, as bytes: a file that cannot be read is no fault of the PDF. Only a helper that met its memory limit is believed at once, since it measured it. One that took too long is held against the PDF only when it had a processor for at least half of that time: PDFs that never finish keep one busy, and on a Mac with too much to do, or with a slow disk, a sound one waits. What was given up on for a passing reason is tried again at the next start, or when the person opens the PDF. What was given up on for good (no PDF at all, no first picture, the words of a page or of all that follow) is tried once more in each run when the person opens it, since nothing else could take a wrong verdict back. The web view is told 503 ("not now") instead of 404 ("there is none"), and the interface asks again. A page that was drawn too slowly is tried once more, then left until nobody has looked for a while. A picture goes out whole or not at all.

## Not proven

- A downloaded app that macOS still holds in quarantine, and the first start after an update by Sparkle. Both are hand checks of a release. If the helper cannot start, PDFs are plain cards and the log says why. Nothing is opened in the app instead.
- macOS 27. The tests and smoke say whether the wall stands there.

## Consequences

- The first page of a PDF comes about 40 to 50 ms after it is asked for, about 20 of them for the start. The others cost what they did in the app, within a millisecond or two.
- To start a helper is most of what a small PDF costs. So the queue takes a PDF in one step: count, first page, the words of its first 50 pages, all from one helper. PDFs leave one worker of the queue free, so that pictures never wait behind one that takes minutes. Two hundred small PDFs added at once took 11.5 s instead of 7.1 s, and about 30 ms of processor time more for each (release builds, turn about).
- Pictures of saved JPEGs in a PDF are decoded in software, since the wall keeps the helper from the hardware decoder. By eye there is no difference.
- What earlier builds set aside is read anew.
- An iPhone lets no app start a process. Everything but `SquurlPDF`, `PDFChild` and `PDFTool` could move there as it is; those would need another way.
- Pictures could be read by the same helper later. Videos need much more of the system, and were not looked into.
