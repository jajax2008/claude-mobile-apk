#!/usr/bin/env bash
# Generates every Android launcher icon from the SVGs in this folder.
# Run AFTER `npx cap add android` (the res tree only exists once the platform is added).
#
#   bash resources/android-icons.sh
#
# Requires rsvg-convert (Debian/Ubuntu: apt-get install librsvg2-bin).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/resources"
RES="$ROOT/android/app/src/main/res"

if [ ! -d "$RES" ]; then
  echo "error: $RES not found. Run 'npx cap add android' first." >&2
  exit 1
fi
command -v rsvg-convert >/dev/null 2>&1 || {
  echo "error: rsvg-convert not installed (apt-get install -y librsvg2-bin)." >&2
  exit 1
}

render() { # render <src.svg> <px> <dest.png>
  rsvg-convert -w "$2" -h "$2" "$1" -o "$3"
}

# Legacy icon 48dp, adaptive layers 108dp, per density.
for entry in mdpi:1 hdpi:1.5 xhdpi:2 xxhdpi:3 xxxhdpi:4; do
  density="${entry%%:*}"
  scale="${entry##*:}"
  icon=$(awk -v s="$scale" 'BEGIN{printf "%d", 48*s}')
  layer=$(awk -v s="$scale" 'BEGIN{printf "%d", 108*s}')

  out="$RES/mipmap-$density"
  mkdir -p "$out"

  render "$SRC/icon.svg"            "$icon"  "$out/ic_launcher.png"
  render "$SRC/icon-round.svg"      "$icon"  "$out/ic_launcher_round.png"
  render "$SRC/icon-foreground.svg" "$layer" "$out/ic_launcher_foreground.png"
  render "$SRC/icon-background.svg" "$layer" "$out/ic_launcher_background.png"

  echo "  mipmap-$density: ${icon}px icon, ${layer}px adaptive layers"
done

# Adaptive icon descriptors (API 26+). Capacitor ships these too; overwrite them so
# the launcher always resolves our foreground/background mipmaps.
mkdir -p "$RES/mipmap-anydpi-v26"
cat > "$RES/mipmap-anydpi-v26/ic_launcher.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
XML
cp "$RES/mipmap-anydpi-v26/ic_launcher.xml" "$RES/mipmap-anydpi-v26/ic_launcher_round.xml"

echo "Launcher icons written to android/app/src/main/res"
