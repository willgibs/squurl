# A collection as one file

"Smart ring.squurl" holds a collection to be sent to somebody: its pictures, videos, PDFs, links and notes, with their titles, sources and order. This page is the format, and what a reader refuses. The commands: `collections.saveFile` and `moves.look` (`packages/api/README.md`, "A collection as one file"). What is promised across versions: `docs/compatibility.md`.

## The container

A plain ZIP whose entries are stored, not compressed. Pictures are compressed already, so nothing is lost by it, and no file can come out larger than it went in. Renamed to `.zip` it opens anywhere, and the pictures in it have names that a person reads: `Smart ring/001 Movement, seventeen jewels.jpg`.

A reader takes only this much of ZIP, and refuses the file for anything else:

- The file is at most 4,294,967,295 bytes. It ends with an end record of 22 bytes, without a comment, for one disk. The directory ends where that record begins. There are at most 10,000 entries and 8 MB of directory. No ZIP64.
- Each entry is stored (method 0), its two sizes are the same, and of its flags only bit 11 may be set (its name is UTF-8). It is a regular file, by its Unix mode where it has one: no folder, no link.
- The entries lie one after the other in the order of the directory, from the first byte of the file to the first of the directory, without a gap or an overlap. The header before an entry says of its name, sizes, checksum, method, flags and date what the directory says. Extra fields and an entry's comment are passed over.
- A name is 1 to 512 bytes of UTF-8 without control characters and backslashes, is not absolute, and has no empty part, `.` or `..`. No two are the same, whatever their capitals and however their accents are composed.
- The first entry is `squurl.json`, at most 16 MB, and its checksum is right.

A reader never makes a path of a name in the file.

## `squurl.json`

UTF-8, at most 64 levels deep. It begins with these very bytes, `N` being one or more digits: `{"reads":N,`. So the oldest version that can open a file is known before anything else is looked at, also where a later version changes the rest.

```json
{"reads":1,
 "format": 2,
 "name": "Smart ring",
 "color": "#e0c02b",
 "cover": 0,
 "inside": [{ "name": "Surfaces", "color": "#1f8a8b", "cover": 1 }],
 "items": [
   { "kind": "file", "file": "Smart ring/001 Movement.jpg", "color": "#8a6b3f",
     "title": "Movement, seventeen jewels", "author": "Orsund",
     "source": "https://example.com/work", "sourceTitle": "Work",
     "tags": ["brass"], "note": "The bridge.",
     "details": [{ "x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5, "words": "This curve" }],
     "description": { "words": "A watch movement seen from above.", "by": "agent",
                      "app": "Claude Code", "language": "en" } },
   { "kind": "link", "url": "https://example.com/", "picture": "Smart ring/002 Example.png", "in": [0, 1] },
   { "kind": "note", "text": "Warm metal, cold light.", "title": "Mood" }
 ]}
```

| Field | Rule |
|---|---|
| `reads` | The oldest format whose readers can open this file. |
| `format` | The format it is written in. A later one adds fields and kinds, and leaves `reads` alone where an older reader still gets everything that matters. 2 has `description`, which a reader of 1 passes over. |
| `name` | What the collection is called. |
| `color`, `cover` | Its color, and which of `items` (from 0) is its cover. Both may be missing. |
| `inside` | The collections inside it that hold something, in their order, at most 500. They hold no others. |
| `items` | At most 2,000, in the order the sender's grid showed them, the newest first. |

An item has a `kind`:

- `file`: `file` names its entry. What it is, its bytes say, never a name. `fileName` is what it was called on the sender's Mac, for one that has no title: a title is what the sender calls it now, and the file's name can say what they would not.
- `link`: `url`, and in `picture` the entry with the picture of its page, if it had one.
- `note`: `text`.

Any of them may have `title`, `author`, `source`, `sourceTitle`, `tags`, and `in`: the collections it is in, 0 for the collection itself and n for the nth of `inside`; without it, `[0]`. A file or a link may have `note` and `details`: places as `DetailPlace` has them, with `words` or none. They are there only when the sender asked for them.

So may `description`, what its picture shows: `words`, one line of at most 300 characters; `by`, who wrote them, `person` for the sender and `agent` for an app of theirs; `app`, what that is called; and `language` (BCP 47). It is there only when the sender asked for it, and never one that was written for a picture the item no longer has. A reader takes any other `by` for `agent`, and leaves out what an agent says when it holds a web or mail address. None of it becomes the words of the person who opens the file: it is shown as the sender's or as the app's, their own lie over it, and an agent of theirs is told whose it is.

A file, or a link with a picture, may have `color`, `#rrggbb`: the color its place has until the reader has drawn the picture itself. It is the average of the picture in linear light, or for one with a clear ground the color of the tile it is seen on, as in the sender's own grid. Anything else there is as if there were none. It is a stand-in and nothing more: a reader puts its own color in its place as soon as it has one, and never writes this one into a library. The shape of a picture is taken from the picture's own head, not from `squurl.json`.

There are no small pictures in the file, and none are to be added. A reader could show one sooner than its own, but nobody can say that it shows the same as the original until the original is decoded, and by then the reader has its own. A person decides by what they see, so they see nothing that they might not get. For the same reason the thumbnail inside an original (EXIF) is never shown.

A reader passes over a field it does not know. It leaves out an item whose kind it does not know, whose record cannot be read, whose entry is missing, or whose bytes are damaged or are no picture, video, PDF or SVG, says how many, and takes the rest. The files are a stranger's, whoever opens them: a program, a script, an installer, a disk image or the location of another file is left out whatever it is called, and what is taken is stored under an ending its bytes bear out, with macOS's note that it came from elsewhere. An entry belongs to one item: a second that names it is left out. An address that is not http or https, or that holds a name and password, is dropped. Texts are cut at the contract's lengths, and characters nobody can see are taken out. An address with such characters is taken as a browser writes it. Of the tags it takes 200 for an item, the first 1,000 different ones of the file, and 40,000 of them given; of the collections an item is in beside its first, 20,000 for all items together.

## What is never in it

Paths, ids, dates, view counts, a collection inside whose items all stay out, activity, who made a detail, hidden items, the Trash, boards, small pictures, and what Squurl read in the pictures but one color of each: the other Mac reads them itself. An address on this Mac or the local network is left out as a source, and the title of that page with it. A name and password are taken out of every address, and the query of a source goes when one of its names is that of a key (`token`, `sig`, `key`, `X-Amz-…` and the like), as does such a part of its path (`;jsessionid=…`). A saved link goes with its query, since that is the item.

That is said of `squurl.json`. The pictures, videos and PDFs themselves are the sender's files, byte for byte but for the place where they were taken: what else is written in one goes along, such as the day, the camera, and who made it. The place is looked for in pictures, MP4 and QuickTime files. Other videos (MTS, MKV, WebM, AVI, MPEG, WMV) can hold it in ways Squurl does not read: they go along, and Squurl says how many it could not check. It does not look for one inside a PDF or an SVG.
