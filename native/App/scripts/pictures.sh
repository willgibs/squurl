#!/usr/bin/env bash
# Pictures of the real app (`just pictures`): the built Debug app, on a temporary support folder
# (SQUURL_SUPPORT) and so a temporary library, never the person's, seeds a library that looks like
# a person's through the Core API and writes one PNG of its window per state, in Light and Dark at
# three widths, with contact sheets and MISSING.txt (ShellPictures.swift). A picture that was asked for
# and could not be drawn fails the run, and its last line names it. The window is never on screen and
# the app never takes the focus. Leaves nothing running and removes the temporary folder.
# SQUURL_PICTURES_FOLDER=<folder> brings in that folder in place of the one made here; it is only read.
# Usage: native/App/scripts/pictures.sh [pattern] [path/to/Debug/Squurl.app]
# SQUURL_PICTURES_TEXT=<110, 125 or 150> draws the interface at that text size, chosen from the menu.
# SQUURL_PICTURES_BARS=1 draws it with scroll bars that always show, as with a mouse: an argument of this
# one start, so no setting of the Mac or of the app is read or changed.
# A pattern (a regular expression) draws only the pictures whose names match, e.g. 'focus-.*-light-default'.
# Output: docs/private/pictures/<yyyy-mm-dd-hhmm>/ in the main checkout (not in git).
set -euo pipefail

only="${1:-}"
app="${2:-native/.build/xcode/Build/Products/Debug/Squurl.app}"
bin="$app/Contents/MacOS/Squurl"
if [ ! -x "$bin" ]; then
  echo "error: $bin is missing; run 'just build-debug' first" >&2
  exit 1
fi
samples="apps/site/src/static/samples/full"
manifest="packages/core-mock/src/sample/library.json"

# In the main checkout, whichever worktree runs it, so every run's pictures are in one place.
main="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
out="$main/docs/private/pictures/$(date +%Y-%m-%d-%H%M)"
[ -e "$out" ] && out="$out-$$"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
# The run must leave the real folders as it found them.
source "$(dirname "$0")/real-folders.sh"
# Short, so the socket path fits sun_path.
sandbox="$(mktemp -d "${TMPDIR:-/tmp}/sqp.XXXXXX")"
pid=""
cleanup() {
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill -TERM "$pid" 2>/dev/null || true
    sleep 5
    kill -9 "$pid" 2>/dev/null || true
  fi
  rm -rf "$sandbox" "$sandbox.log"
}
trap cleanup EXIT

# The seed: up to sixty of the sample pictures with their titles, sources, tags and collections (one
# nested in another), the grid's first row among them, a note, two links, two saved pages with their
# pictures (invented ones, brand/PROVENANCE.md), a one-page PDF, a file of an unknown type, a
# duplicate, and a picture whose file is removed from the library once added.
python3 -I - "$manifest" "$(pwd)/$samples" "$sandbox/fixtures" "$out/seed.json" <<'EOF'
import base64, collections, glob, json, os, re, subprocess, sys
manifest, samples, fixtures, seed_file = sys.argv[1:]
os.makedirs(fixtures)
items = [i for i in json.load(open(manifest))["items"]
         if os.path.exists(os.path.join(samples, i["file"] + ".webp"))]
# Three of the set's own collections: one, the one another sits in, and that other.
sets = json.load(open(manifest))["collections"]
inner = next((c for c in sets if "parent" in c), sets[2])
outer = inner.get("parent", sets[1]["name"])
wanted = [next(c["name"] for c in sets if c["name"] not in (outer, inner["name"])), outer, inner["name"]]
spare = items[-1]
first = [i for i in items[:-1] if set(i.get("collections", [])) & set(wanted)][:18]
chosen = first + [i for i in items[:-1] if i not in first][: 60 - len(first)]
path = lambda i: os.path.join(samples, i["file"] + ".webp")
words = collections.Counter(w.lower() for i in chosen for w in re.findall(r"[A-Za-z]{5,}", i["title"]))
# The grid's first row: one picture per column of the widest grid drawn (Small at 1680 has
# seven), the least tall of the pictures, so the saves without a picture added just before them
# still sit inside the default window's first screen.
lead = sorted(chosen[1:], key=lambda i: i["height"] / i["width"])[:7]
undrawn = os.path.join(fixtures, "Cut short.svg")
with open(undrawn, "w") as f: f.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0')
# A brief of three pages drawn here, original (brand/PROVENANCE.md): a sketch, a palette and notes.
pdf = os.path.join(fixtures, "Spring poster brief.pdf")
def text(x, y, size, words, font="F1", grey=0.12, spacing=0):
    words = words.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)").encode("cp1252")
    return b"%.2f g BT /%s %d Tf %.1f Tc %d %d Td (" % (grey, font.encode(), size, spacing, x, y) + words + b") Tj ET\n"
def rect(x, y, w, h, rgb):
    return b"%.3f %.3f %.3f rg %d %d %d %d re f\n" % (*rgb, x, y, w, h)
def disc(cx, cy, r, rgb):
    k = 0.5523 * r
    return (b"%.3f %.3f %.3f rg %.1f %.1f m " % (*rgb, cx + r, cy)
            + b"%.1f %.1f %.1f %.1f %.1f %.1f c " % (cx + r, cy + k, cx + k, cy + r, cx, cy + r)
            + b"%.1f %.1f %.1f %.1f %.1f %.1f c " % (cx - k, cy + r, cx - r, cy + k, cx - r, cy)
            + b"%.1f %.1f %.1f %.1f %.1f %.1f c " % (cx - r, cy - k, cx - k, cy - r, cx, cy - r)
            + b"%.1f %.1f %.1f %.1f %.1f %.1f c f\n" % (cx + k, cy - r, cx + r, cy - k, cx + r, cy))
brick, vermilion, cream, ink, leaf = (0.61, 0.23, 0.16), (0.89, 0.26, 0.20), (0.95, 0.90, 0.81), (0.14, 0.12, 0.11), (0.33, 0.42, 0.27)
page = text(54, 740, 8, "STUDIO BRIEF \xb7 NO. 14", grey=0.45, spacing=1.2)
page += text(54, 702, 34, "Spring poster", "F2") + text(54, 680, 13, "Botanical society open days, April", grey=0.35)
page += rect(54, 664, 504, 0.6, (0.75, 0.75, 0.75))
page += rect(54, 404, 504, 244, cream) + rect(54, 404, 504, 70, brick)
page += rect(303, 474, 6, 96, leaf) + disc(276, 520, 20, leaf) + disc(336, 534, 18, leaf)
for dx, dy in [(0, 34), (32, 10), (20, -28), (-20, -28), (-32, 10)]:
    page += disc(306 + dx, 586 + dy, 24, vermilion)
page += disc(306, 586, 15, (0.97, 0.78, 0.36))
page += text(70, 430, 22, "OPEN DAYS  12 - 13 APRIL", "F2", grey=0.97, spacing=1.5)
y = 372
for head, lines in [
    ("Goal", ["One poster for the society's open days, read", "from across the street. The flower carries it;",
              "the words stay small and few."]),
    ("Feeling", ["Warm, early, a little hand-made. Woodblock", "reds rather than shop-window reds: between",
                 "brick and vermilion, never pink."]),
    ("Must include", ["Open days, 12 and 13 April", "The glasshouses, 10 to 4", "Free entry; members' tours at 11"]),
]:
    page += text(54, y, 10, head, "F2")
    for n, line in enumerate(lines):
        page += text(54, y - 16 - 14 * n, 10, line, grey=0.25)
    y -= 30 + 14 * len(lines)
page += text(330, 372, 10, "Palette", "F2")
for n, (name, rgb) in enumerate([("Brick", brick), ("Vermilion", vermilion), ("Paper", cream), ("Ink", ink)]):
    page += rect(330 + 58 * n, 306, 48, 48, rgb) + text(330 + 58 * n, 292, 8, name, grey=0.35)
page += text(330, 256, 10, "Notes", "F2")
for n, line in enumerate(["Two colours and the paper, risograph.", "Try the woodblock prints in Posters",
                          "before the swatch book.", "A2 and a square for the newsletter."]):
    page += text(330, 240 - 14 * n, 10, line, grey=0.25)
page += rect(54, 70, 504, 0.6, (0.75, 0.75, 0.75)) + text(54, 54, 8, "Draft 2 \xb7 for the 14 March review", grey=0.45)
second = rect(0, 0, 612, 792, cream) + text(54, 740, 8, "TYPE", grey=0.45, spacing=1.2)
second += text(46, 520, 220, "Aa", "F2") + text(54, 480, 13, "Set large for the street, small for the hand.", grey=0.35)
for n, line in enumerate(["ABCDEFGHIJKLM", "NOPQRSTUVWXYZ", "0123456789"]):
    second += text(54, 410 - 48 * n, 40, line, "F2")
for n, line in enumerate(["The words stand on one line under the flower and are never set over it.",
                          "Dates take the bold, hours the regular; nothing is set in capitals but the title.",
                          "Leave the width of one letter free on every side."]):
    second += text(54, 250 - 16 * n, 11, line, grey=0.25)
third = text(54, 552, 8, "COLOR", grey=0.45, spacing=1.2)
for n, (name, rgb) in enumerate([("Brick", brick), ("Vermilion", vermilion), ("Paper", cream), ("Leaf", leaf), ("Ink", ink)]):
    third += rect(54 + 138 * n, 120, 126, 400, rgb) + text(54 + 138 * n, 100, 11, name, grey=0.35)
font = b"<< /Type /Font /Subtype /Type1 /BaseFont /%s /Encoding /WinAnsiEncoding >>"
objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R 7 0 R 9 0 R] /Count 3 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(page) + page + b"\nendstream",
        font % b"Helvetica", font % b"Helvetica-Bold"]
for body, box in [(second, b"612 792"), (third, b"792 612")]:
    objs += [b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %s] /Contents %d 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>" % (box, len(objs) + 2),
             b"<< /Length %d >>\nstream\n" % len(body) + body + b"\nendstream"]
data, offsets = b"%PDF-1.4\n", []
for n, o in enumerate(objs, 1):
    offsets.append(len(data))
    data += b"%d 0 obj\n" % n + o + b"\nendobj\n"
xref = len(data)
data += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
data += b"".join(b"%010d 00000 n \n" % o for o in offsets)
data += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
open(pdf, "wb").write(data)
# A person's own folder of pictures, for Bring In a Folder…: one folder for each collection of the
# set, one in another, the rest loose, a month between them; and under Archive older ones, enough
# that they are seen on their way (the same pictures with other bytes at their end).
folder = os.environ.get("SQUURL_PICTURES_FOLDER") or os.path.join(fixtures, "Inspiration")
if not os.path.exists(folder):
    outside = {c["name"]: c.get("parent", "") for c in sets}
    def put(i, where, n, more=b""):
        os.makedirs(os.path.join(folder, where), exist_ok=True)
        file = os.path.join(folder, where, i["title"].replace("/", ":") + ".webp")
        with open(file, "wb") as f: f.write(open(path(i), "rb").read() + more)
        os.utime(file, (n, n))
    for n, i in enumerate(items):
        name = (i.get("collections") or [""])[0]
        put(i, os.path.join(outside.get(name, ""), name), 1.76e9 - n * 30 * 86400)
        for year in range(5):
            put(i, f"Archive/{2014 - year}", 1.41e9 - (n + year * len(items)) * 86400, b"%d" % year)
    open(os.path.join(folder, "Read me first.txt"), "w").write("Old jobs are under Archive.")
# A library of the app Eagle, made after its public description of its data: with everything its panel
# has a sentence for, and marked as macOS marks a folder that it shows as a file.
eagle = os.path.join(fixtures, "Work.library")
if not os.path.exists(eagle):
    within = [{"id": f"F{n}", "name": name, "children": []} for n, name in enumerate(["Posters", "Objects", "Rooms"])]
    def record(folder, held):
        os.makedirs(folder, exist_ok=True)
        json.dump(held, open(os.path.join(folder, "metadata.json"), "w"))
    record(eagle, {"folders": within + [{"id": "L", "name": "Clients", "password": "x", "children": []}],
                   "smartFolders": [{"id": "S", "name": "Red", "conditions": []}]})
    for n, i in enumerate(items):
        held = {"id": f"K{n}", "name": i["title"].replace("/", "_"), "ext": "webp", "tags": i.get("tags", []),
                "folders": [f"F{n % 3}"], "modificationTime": (1.6e9 - n * 86400) * 1000}
        if n % 5 == 0: held["star"] = 1 + n % 4
        if n % 7 == 1: held["annotation"] = "Seen in a window in Basel."
        if n % 9 == 2: held["comments"] = [{"id": "c", "x": 1, "y": 1, "width": 9, "height": 9, "annotation": "This"}]
        if n % 11 == 3: held["isDeleted"] = True
        if n % 13 == 4: held["folders"] = ["L"]
        where = os.path.join(eagle, "images", f"K{n}.info")
        record(where, held)
        open(os.path.join(where, held["name"] + ".webp"), "wb").write(open(path(i), "rb").read())
    subprocess.run(["xattr", "-wx", "com.apple.FinderInfo", "0000000000000000200000" + "00" * 21, eagle], check=True)
# Four screenshots of one app, seconds apart, and one of another before them, named as macOS names them;
# and a picture that is nowhere in the library. The same pictures as the samples, with other bytes at their end.
shots = os.path.join(fixtures, "Screenshots")
os.makedirs(shots)
flat = sorted(chosen[8:], key=lambda i: abs(i["height"] / i["width"] - 0.66))[:6]
def copied(i, where, more):
    with open(where, "wb") as f: f.write(open(path(i), "rb").read() + more)
    return where
taken = [("Tideline", "2.41.09")] + [("Harbor", f"3.07.{10 + 9 * n}") for n in range(4)]
shots = [{"path": copied(flat[n], os.path.join(shots, f"Screenshot 2026-12-22 at {at} PM.webp"), b"shot"), "app": app}
         for n, (app, at) in enumerate(taken)]
# A lamp, a kettle and a chair, to be lifted out of their pictures.
by_file = {i["file"]: i for i in items}
things = [{"title": by_file[f]["title"], "path": copied(by_file[f], os.path.join(fixtures, f"{f}.webp"), b"thing")}
          for f in ("space-02", "prod-14", "prod-08")]
stranger = copied(flat[5], os.path.join(fixtures, "From a friend.webp"), b"stranger")
unknown = os.path.join(fixtures, "Palette export.sqx")
open(unknown, "wb").write(bytes((i * 37 + 11) % 256 for i in range(4096)))
json.dump({
    "samples": [{"path": path(i), "title": i["title"], "sourceUrl": i.get("sourceUrl"),
                 "sourceTitle": i.get("sourceTitle"), "tags": i.get("tags", []),
                 "collections": i.get("collections", []), "lead": i in lead} for i in chosen],
    "collections": [{"name": wanted[0]}, {"name": outer}, {"name": inner["name"], "parent": outer}],
    "note": "Looking for a warmer red for the spring poster: somewhere between brick and vermilion. "
            "The woodblock prints have it; try those before the swatch book.",
    # Notes of three more lengths, so the grid shows a note's card by its length.
    "noteShort": "Try the brick red from the woodblock prints.",
    "noteParagraph": "Spacing for the catalogue: keep the captions at the body size and in the "
                     "lighter weight, so the pictures carry the page. Margins wider at the foot "
                     "than at the head, and the running heads small and quiet.",
    "noteLong": "Notes from the print room visit.\n\nThe woodblock reds are not one red: the early "
                "sheets lean towards brick, the later ones towards vermilion, and the difference is "
                "mostly the paper showing through. Ask whether we can photograph two sheets side by "
                "side under the same light.\n\nFor the poster, start from the brick and warm it only "
                "where the type sits. The swatch book's nearest match is too orange on screen but "
                "close in print, so proof it before deciding.\n\nThings to bring next time: the grey "
                "card, the small loupe, a list of the sheet numbers we liked, and the measurements of "
                "the frame, so the crops can be planned before the scans come back.",
    "link": "https://example.com/type-specimens", "linkTitle": "Type specimens to revisit",
    "linkBare": "https://example.org/notes/grids-and-margins",
    # Saved from Chrome with what the tab showed: a dark page and a white one.
    "pages": [{"url": f"https://{site}/", "title": title,
               "picture": base64.b64encode(open(f"apps/workbench/src/shell/media/pages/{name}.jpg", "rb").read()).decode()}
              for name, site, title in [("ondel", "ondel.example", "Ondel Glassworks"),
                                        ("paperfield", "paperfield.example", "Mollen, a wide sans in nine weights")]],
    # Logos and the like, on nothing (brand/PROVENANCE.md).
    "clear": [os.path.abspath(f"apps/workbench/src/shell/media/clear/{name}.png")
              for name in json.load(open("apps/workbench/src/shell/media/clear/grounds.json"))],
    # As design tools write them, and one that is cut short.
    "svgs": sorted(glob.glob(os.path.abspath("apps/workbench/src/shell/media/svg/*.svg"))),
    "undrawn": undrawn,
    "pdf": pdf, "unknown": unknown, "duplicate": path(chosen[0]), "removed": path(spare), "folder": folder,
    "eagle": eagle, "shots": shots, "stranger": stranger, "things": things,
    "reel": os.path.abspath("apps/site/src/static/samples/play/loop-02.mp4"),
    "search": words.most_common(1)[0][0] if words else "poster",
}, open(seed_file, "w"))
EOF

# A clone of the app (copy on write, so nearly free) under the sandbox: `just smoke`'s check that
# no Debug copy is left behind looks for the build folder's path, and must not see this run.
cp -Rc "$app" "$sandbox/Squurl.app"
status=0
bars=()
[ -z "${SQUURL_PICTURES_BARS:-}" ] || bars=(-AppleShowScrollBars Always)
launch() {
  env ${only:+"SQUURL_PICTURES_ONLY=$only"} "$@" SQUURL_SUPPORT="$sandbox" "$sandbox/Squurl.app/Contents/MacOS/Squurl" --pictures "$out" ${bars[@]+"${bars[@]}"} >>"$sandbox.log" 2>&1 &
  pid=$!
  # The app's own watchdog (ShellPictures.watchdogSeconds, 3000 s) names the step it stopped in.
  for _ in $(seq 1 6200); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.5
  done
  if kill -0 "$pid" 2>/dev/null; then
    echo "pictures: FAIL the app never ended"
    status=1
  else
    wait "$pid" || status=$?
    pid=""
  fi
}
launch
# Squurl quit and opened again on the same library: what was made is there as it was. Also after a
# run that left pictures out, but not after one that was stopped before its sheets.
if [ -z "$pid" ] && [ -s "$out/ids.json" ] && [ -s "$out/sheet-01.png" ]; then
  launch SQUURL_PICTURES_AGAIN=1
  # And on a disk that is ejected while it is open: a folder that Squurl is told is one.
  if [ -z "$pid" ]; then
    mkdir "$sandbox/Field Drive"
    mv "$sandbox/Main.squurllibrary" "$sandbox/Field Drive/"
    launch SQUURL_PICTURES_ON_DISK=1 SQUURL_LIBRARY="$sandbox/Field Drive/Main.squurllibrary"
  fi
fi
grep "^pictures:" "$sandbox.log" | grep -vE "^pictures: (FAIL not drawn: |WRONG )" || true
for need in MISSING.txt sheet-01.png; do
  [ -s "$out/$need" ] || { echo "pictures: FAIL no $need"; status=1; }
done
rm -f "$out/seed.json" "$out/ids.json"
# What went out as a PDF is looked at here, its first page.
for pdf in "$out"/*.pdf; do
  [ ! -e "$pdf" ] || sips -s format png -Z 1600 "$pdf" --out "${pdf%.pdf}.png" >/dev/null || status=1
done
echo "pictures: $out"
real_folders_same pictures || status=1
# Last, for whoever reads only the end: an error in a picture that is not meant to show one, a page that
# was refused something, and what was asked for and has no picture (MISSING.txt says why).
if grep "^pictures: WRONG " "$sandbox.log"; then
  echo "pictures: FAIL something is wrong in what was drawn"
  status=1
fi
undrawn="$(sed -n 's/^pictures: FAIL not drawn: //p' "$sandbox.log" | paste -sd , - | sed 's/,\([^ ]\)/, \1/g')"
if [ -n "$undrawn" ]; then
  echo "pictures: FAIL not drawn: $undrawn"
  status=1
fi
exit "$status"
