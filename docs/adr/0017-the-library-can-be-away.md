# 0017: The library can be away

A library can lie on a disk that is not always connected. Until now Squurl opened the one at the usual place and made a new one when nothing was there. With a disk that is away that is an empty library, which looks like the loss of everything, and into which a person then goes on saving.

## Decision

- **Which library is the library is noted**, in `library-place.json` in the support folder: its id, its path, and the volume's own number, name and the path below it. The file is replaced in one step, and one written by a newer Squurl is never rewritten.
- **Squurl makes a library by itself once**: at the first start on this Mac, and it notes that before it makes anything. Where a library is noted, or where the support folder shows that Squurl was here before, none is ever made without a person asking.
- **A disk is known by its number**, not by its name or mount point, and a library by its id. Another disk of the same name, or another library at the same path, is not taken for the one that is missing.
- **One seat holds the library** (`LibrarySeat`): it opens it, lets it go with its disk, takes it back, and opens another. Every change happens there, one after the other, and whoever uses the library asks the seat. The socket, the registry and the Inbox stay as they are meanwhile, so what is saved waits and comes in later.
- **macOS asks before it takes a disk away, and Squurl agrees**, once the library is closed. It never keeps a disk from going.
- **A library that is moved in Finder while it is open is let go** as the person comes back to Squurl, which knows its files by their path, and then it is asked for as at a start. Until then nothing is written at the old place: a folder made there would hold what is saved, apart from the library that names it.
- **No library is forgotten for another.** One that is left, missing or open, is remembered beside the one that is opened in its stead, however many there are, until it is opened again or a person says to forget it. So whoever goes back to the library on a disk still finds what they saved while the disk was away. Only an open one with nothing in it is not remembered.
- **The window begins anew with each library that opens.** Nothing that was drawn from one is shown with the next, which can be another.
- **Only the app hears where the library is.** Agents, the command line and the extension hear that it is away, and neither the disk's name nor a path.

## What it costs

A person who moves the library in Finder is asked once where it is now, where Squurl would have made a new one without a word. A Mac on which only the support folder was kept asks as well.
