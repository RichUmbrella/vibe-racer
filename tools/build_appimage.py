#!/usr/bin/env python3
"""Package Vibe Racer as a Linux AppImage: dist/VibeRacer-x86_64.AppImage.

The AppImage holds the single-file build (tools/build_single.py) and an AppRun that opens it fullscreen in an app
window of an installed Chromium-based browser (own profile, no tabs or address bar), falling back to the default
browser. It doesn't bundle a browser, which keeps it at a few MB.

Needs mksquashfs (squashfs-tools). The AppImage runtime (the small ELF stub at the front) is copied from an existing
type-2 AppImage: pass --runtime FILE (a runtime binary or any .AppImage), or set APPIMAGE_RUNTIME, or it uses the
first type-2 AppImage found in ~/Applications.

    python3 tools/build_appimage.py [--runtime PATH]
"""
import glob
import os
import pathlib
import shutil
import struct
import subprocess
import sys
import zlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist'
APPDIR = DIST / 'VibeRacer.AppDir'
OUT = DIST / 'VibeRacer-x86_64.AppImage'

APPRUN = r'''#!/bin/sh
# Opens the game fullscreen in an app window of an installed Chromium-based browser, else the default browser.
HERE="$(dirname "$(readlink -f "$0")")"
GAME="$HERE/usr/share/vibe-racer/VibeRacer.html"
# The AppImage mount disappears when this exits, so run the game from a copy outside it.
DATA="${XDG_DATA_HOME:-$HOME/.local/share}/vibe-racer"
mkdir -p "$DATA" && cp -f "$GAME" "$DATA/VibeRacer.html" && GAME="$DATA/VibeRacer.html"
for b in helium chromium chromium-browser google-chrome-stable google-chrome brave-browser brave microsoft-edge-stable microsoft-edge vivaldi-stable vivaldi; do
  if command -v "$b" >/dev/null 2>&1; then
    exec "$b" --app="file://$GAME" --start-fullscreen --user-data-dir="$DATA/profile" --no-first-run \
      --no-default-browser-check --autoplay-policy=no-user-gesture-required --class=VibeRacer "$@"
  fi
done
if command -v firefox >/dev/null 2>&1; then exec firefox --kiosk "file://$GAME"; fi
exec xdg-open "file://$GAME"
'''

DESKTOP = '''[Desktop Entry]
Type=Application
Name=Vibe Racer
Comment=Arcade kart racer with AI-model mascots
Exec=AppRun
Icon=vibe-racer
Categories=Game;ArcadeGame;
Terminal=false
StartupWMClass=VibeRacer
'''


def icon_png(size=256):
    """Rounded purple-to-pink tile with a checkered-flag band: plain zlib PNG, no imaging library."""
    rows = []
    r = size * 0.2
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            dx = max(r - x, 0, x - (size - 1 - r)); dy = max(r - y, 0, y - (size - 1 - r))
            inside = dx * dx + dy * dy <= r * r
            t = (x + y) / (2 * size)
            cr, cg, cb = int(123 + (255 - 123) * t), int(77 * (1 - t) + 77 * t), int(255 * (1 - t) + 141 * t)
            band = size * 0.42 <= y < size * 0.58
            if band:
                c = ((x // (size // 16)) + (y // (size // 16))) % 2
                cr = cg = cb = 250 if c else 26
            row += bytes([cr, cg, cb, 255 if inside else 0])
        rows.append(bytes(row))
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b''.join(rows), 9)) + chunk(b'IEND', b''))


def runtime_bytes(arg):
    """The runtime ELF stub: a whole file if it is a bare runtime, else the part of a type-2 AppImage before its squashfs."""
    candidates = [arg] if arg else [os.environ.get('APPIMAGE_RUNTIME')] if os.environ.get('APPIMAGE_RUNTIME') else \
        sorted(glob.glob(os.path.expanduser('~/Applications/*.AppImage')))
    for f in candidates:
        if not f or not os.path.isfile(f):
            continue
        with open(f, 'rb') as h:
            head = h.read(64)
            if head[:4] != b'\x7fELF' or head[4] != 2:
                continue
            shoff, = struct.unpack_from('<Q', head, 0x28)
            shentsize, shnum = struct.unpack_from('<HH', head, 0x3a)
            end = shoff + shentsize * shnum  # ELF ends at its section header table; the squashfs follows
            h.seek(end)
            sb = h.read(22)
            if sb[:4] == b'hsqs':
                if struct.unpack_from('<H', sb, 20)[0] != 6:
                    continue  # want a zstd-capable runtime, since we build a zstd squashfs
            elif os.path.getsize(f) > end + 4096:
                continue  # not a bare runtime and no squashfs where expected
            h.seek(0)
            return h.read(end), f
    sys.exit('No AppImage runtime found: pass --runtime <type-2 runtime or .AppImage>')


def main():
    arg = sys.argv[sys.argv.index('--runtime') + 1] if '--runtime' in sys.argv else None
    if not shutil.which('mksquashfs'):
        sys.exit('mksquashfs not found (install squashfs-tools)')
    subprocess.run([sys.executable, str(ROOT / 'tools' / 'build_single.py')], check=True)
    runtime, src = runtime_bytes(arg)

    shutil.rmtree(APPDIR, ignore_errors=True)
    share = APPDIR / 'usr' / 'share' / 'vibe-racer'
    share.mkdir(parents=True)
    shutil.copy(DIST / 'VibeRacer.html', share / 'VibeRacer.html')
    (APPDIR / 'AppRun').write_text(APPRUN)
    (APPDIR / 'AppRun').chmod(0o755)
    (APPDIR / 'vibe-racer.desktop').write_text(DESKTOP)
    (APPDIR / 'vibe-racer.png').write_bytes(icon_png())
    os.symlink('vibe-racer.png', APPDIR / '.DirIcon')

    fs = DIST / 'VibeRacer.squashfs'
    fs.unlink(missing_ok=True)
    subprocess.run(['mksquashfs', str(APPDIR), str(fs), '-root-owned', '-noappend', '-comp', 'zstd', '-quiet'], check=True)
    with open(OUT, 'wb') as o:
        o.write(runtime)
        o.write(fs.read_bytes())
    fs.unlink()
    OUT.chmod(0o755)
    print(f'{OUT.relative_to(ROOT)}: {OUT.stat().st_size / 1e6:.1f} MB (runtime from {os.path.basename(src)})')


if __name__ == '__main__':
    main()
