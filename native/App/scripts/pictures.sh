#!/usr/bin/env bash
# Pictures of the real app (`just pictures`): the built Debug app, on a temporary support folder
# (SQUURL_SUPPORT) and so a temporary library, never the person's, seeds a library that looks like
# a person's through the Core API and writes one PNG of its window per state, in Light and Dark at
# three widths, with contact sheets and MISSING.txt (ShellPictures.swift). The window is never on
# screen and the app never takes the focus. Leaves nothing running and removes the temporary folder.
# Usage: native/App/scripts/pictures.sh [pattern] [path/to/Debug/Squurl.app]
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
manifest="apps/site/src/client/sample-library.json"

# In the main checkout, whichever worktree runs it, so every run's pictures are in one place.
main="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
out="$main/docs/private/pictures/$(date +%Y-%m-%d-%H%M)"
[ -e "$out" ] && out="$out-$$"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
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

# The seed: sixty sample pictures with their titles, sources, tags and collections (two of them
# nested), a note, two links, a PDF, a file of an unknown type, a duplicate, and a picture whose
# file is removed from the library once added.
python3 -I - "$manifest" "$(pwd)/$samples" "$sandbox/fixtures" "$out/seed.json" <<'EOF'
import collections, json, os, re, sys
manifest, samples, fixtures, seed_file = sys.argv[1:]
os.makedirs(fixtures)
items = [i for i in json.load(open(manifest))["items"]
         if os.path.exists(os.path.join(samples, i["file"] + ".webp"))]
wanted = ["Posters", "Pattern", "Tilework"]
first = [i for i in items if set(i.get("collections", [])) & set(wanted)][:18]
chosen = first + [i for i in items if i not in first][: 60 - len(first)]
spare = [i for i in items if i not in chosen][0]
path = lambda i: os.path.join(samples, i["file"] + ".webp")
words = collections.Counter(w.lower() for i in chosen for w in re.findall(r"[A-Za-z]{5,}", i["title"]))
pdf = os.path.join(fixtures, "Spring poster brief.pdf")
body = b"BT /F1 24 Tf 72 720 Td (Spring poster brief) Tj ET"
objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(body) + body + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
data, offsets = b"%PDF-1.4\n", []
for n, o in enumerate(objs, 1):
    offsets.append(len(data))
    data += b"%d 0 obj\n" % n + o + b"\nendobj\n"
xref = len(data)
data += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
data += b"".join(b"%010d 00000 n \n" % o for o in offsets)
data += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
open(pdf, "wb").write(data)
unknown = os.path.join(fixtures, "Palette export.sqx")
open(unknown, "wb").write(bytes((i * 37 + 11) % 256 for i in range(4096)))
json.dump({
    "samples": [{"path": path(i), "title": i["title"], "sourceUrl": i.get("sourceUrl"),
                 "sourceTitle": i.get("sourceTitle"), "tags": i.get("tags", []),
                 "collections": i.get("collections", [])} for i in chosen],
    "collections": [{"name": "Posters"}, {"name": "Pattern"}, {"name": "Tilework", "parent": "Pattern"}],
    "note": "Looking for a warmer red for the spring poster: somewhere between brick and vermilion. "
            "The woodblock prints have it; try those before the swatch book.",
    "link": "https://example.com/type-specimens", "linkTitle": "Type specimens to revisit",
    "linkBare": "https://example.org/notes/grids-and-margins",
    "pdf": pdf, "unknown": unknown, "duplicate": path(chosen[0]), "removed": path(spare),
    "search": words.most_common(1)[0][0] if words else "poster",
}, open(seed_file, "w"))
EOF

# A clone of the app (copy on write, so nearly free) under the sandbox: `just smoke`'s check that
# no Debug copy is left behind looks for the build folder's path, and must not see this run.
cp -Rc "$app" "$sandbox/Squurl.app"
env ${only:+"SQUURL_PICTURES_ONLY=$only"} SQUURL_SUPPORT="$sandbox" "$sandbox/Squurl.app/Contents/MacOS/Squurl" --pictures "$out" >"$sandbox.log" 2>&1 &
pid=$!
# The app's own watchdog (ShellPictures.watchdogSeconds, 3000 s) names the step it stopped in.
status=0
for _ in $(seq 1 6200); do
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.5
done
if kill -0 "$pid" 2>/dev/null; then
  echo "pictures: FAIL the app never ended"
  status=1
else
  wait "$pid" || status=$?
fi
pid=""
grep "^pictures:" "$sandbox.log" || true
for need in MISSING.txt sheet-01.png; do
  [ -s "$out/$need" ] || { echo "pictures: FAIL no $need"; status=1; }
done
rm -f "$out/seed.json"
echo "pictures: $out"
exit "$status"
