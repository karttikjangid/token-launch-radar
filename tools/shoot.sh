#!/bin/sh
# Rebuild out/ from the snapshot and capture the three screenshots the judge reads, with headless Chrome.
# Each view is a URL hash, so every capture is the page's own state, not a mock-up:
#   1-board.png     the full board, ranked by implied value
#   2-detail.png    one protocol's detail view (value waterfall, farm plan, curve, peers, verdict)
#   3-filtered.png  the board filtered to FARM verdicts below the floor, sorted by net per hour
# Usage: sh tools/shoot.sh [path/to/snapshot-dir]   (then run main.ts again so dossier.json carries them)
set -e
cd "$(dirname "$0")/.."
INPUT="${1:-../token-radar-01-kit/input}"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
SIZE="${SIZE:-1440,1440}"
rm -rf out && mkdir -p out screenshots
MAKEFUN_OUTPUT_DIR=out node main.ts --input "$INPUT" >/dev/null 2>&1 || true   # first pass: the page and data.js
PAGE="file://$PWD/out/dashboard/index.html"
# Chrome writes a full-colour PNG; ffmpeg maps it to a 256-colour palette (no dither), which looks the same
# on a flat UI at under half the bytes, so three captures stay well inside the dossier's 1.5 MiB.
shot() {
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size="$SIZE" \
    --virtual-time-budget=10000 --screenshot="$PWD/out/raw-$1" "$PAGE#$2" >/dev/null 2>&1 || true
  ffmpeg -loglevel error -y -i "out/raw-$1" -vf "split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none" "screenshots/$1"
  rm -f "out/raw-$1"
  echo "screenshots/$1 $(wc -c < "screenshots/$1") bytes  <- #$2"
}
shot 1-board.png "v=board"
shot 2-detail.png "p=${DETAIL:-curvance}"
shot 3-filtered.png "${FILTER:-tier=early&verdict=farm&sort=ph}"
MAKEFUN_OUTPUT_DIR=out node main.ts --input "$INPUT"
