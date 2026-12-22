#!/usr/bin/env bash
# Makes the grounds the home page's panels lie on, by day and by night, in src/static/grounds/, from
# three of our own pictures: satin (mat-20), dunes (space-03) and a paper valley (illus-20).
#
#   apps/site/scripts/grounds.sh <folder with those pictures at full size>
#
# They are a part of the page's design and not of the sample library: a new set of samples leaves
# them as they are. brand/PROVENANCE.md names each with the picture it comes from. Needs ffmpeg.
set -euo pipefail
from=${1:?the folder of the full pictures}
out="$(cd "$(dirname "$0")/.." && pwd)/src/static/grounds"
mkdir -p "$out"

make() { # <picture> <name> <filters>
  ffmpeg -v error -y -i "$from/$1.webp" -vf "$3" -frames:v 1 -c:v libwebp -quality 92 -map_metadata -1 "$out/$2.webp"
  echo "grounds: $2.webp $(($(wc -c < "$out/$2.webp") / 1024)) KB"
}

# A panel is at most 1,260 wide. The grounds are soft, so a fifth more than that is all a Retina
# screen can show of them; a little noise keeps their long gradients from banding.
width="scale=1512:-2:flags=lanczos"
grain="noise=alls=3:allf=u,format=yuv420p"

# Satin, first without its color: its light and dark, then a color for each.
satin="format=gbrp16le,colorchannelmixer=rr=.55:rg=.45:rb=0:gr=.55:gg=.45:gb=0:br=.55:bg=.45:bb=0,$width,gblur=sigma=1.8,curves=all='0/0 0.02/0.03 0.18/0.42 0.36/0.74 0.62/1 1/1'"
make mat-20 pearl "crop=1500:967:0:0,$satin,curves=r='0/0.70 0.45/0.845 1/0.978':g='0/0.735 0.45/0.865 1/0.953':b='0/0.83 0.45/0.925 1/0.925',$grain"
make mat-20 pearl-night "crop=1500:967:0:0,$satin,curves=r='0/0.055 0.45/0.165 1/0.50':g='0/0.065 0.45/0.185 1/0.53':b='0/0.115 0.45/0.29 1/0.66',$grain"

# The panel of the search takes the color looked for: `silk` lays its light and dark over that
# color, and `glow`, its shine alone, lies on top.
turned="crop=1500:572:0:300,hflip,$satin"
shine() { # <curve> <green> : white where it shines, a little warm, and clear elsewhere
  echo "$turned,format=gray,curves=all='$1',split[a][b];[b]lutyuv=y=255[w];[w]format=rgb24,colorchannelmixer=rr=1:gg=$2:bb=.85,format=yuva420p[c];[a]format=gray[m];[c][m]alphamerge"
}
make mat-20 silk "$turned,curves=all='0/0.58 0.45/0.775 1/0.97',$grain"
make mat-20 silk-night "$turned,curves=all='0/0.10 0.45/0.27 1/0.56',$grain"
make mat-20 glow "$(shine '0/0 0.4/0 1/0.92' .965)"
make mat-20 glow-night "$(shine '0/0 0.5/0 1/0.3' .95)"

# The sand before the mirror, seen through the four steps.
sand="format=gbrp16le,$width,gblur=sigma=1.3"
make space-03 dunes "crop=1500:395:0:1405,$sand,curves=all='0/0.30 0.5/0.72 0.8/0.93 1/1',$grain"
make space-03 dunes-night "crop=1500:395:0:1405,eq=saturation=0.5,$sand,curves=r='0/0.04 0.5/0.15 0.8/0.34 1/0.5':g='0/0.04 0.5/0.135 0.8/0.27 1/0.42':b='0/0.08 0.5/0.24 0.8/0.35 1/0.46',$grain"

# Two stretches of the valley's paper ridges, clear of its sun and its trees. So soft that half the
# width of their plates is enough.
ridges="format=gbrp16le,scale=900:752:flags=lanczos,gblur=sigma=18"
day="eq=saturation=.62,format=gbrp16le,curves=all='0/0.40 0.5/0.77 0.85/0.94 1/0.97'"
dusk="eq=saturation=.35,format=gbrp16le,curves=r='0/0.035 0.5/0.135 0.85/0.28 1/0.4':g='0/0.035 0.5/0.115 0.85/0.215 1/0.32':b='0/0.085 0.5/0.225 0.85/0.36 1/0.48'"
for stretch in "ridge 415:347:330:560" "valley 460:385:900:545"; do
  read -r name crop <<< "$stretch"
  make illus-20 "$name" "crop=$crop,$ridges,$day,$grain"
  make illus-20 "$name-night" "crop=$crop,$ridges,$dusk,$grain"
done
