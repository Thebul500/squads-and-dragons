"""Builds compact terrain height grids from squadcalc.app heightmaps for line-of-sight checks.

Each map becomes public/terrain/<map>.bin: a 256x256 grid of little-endian uint16 heights in
decimeters, row-major from the map's top-left corner. Height = (255 + R - B) * landscapeScale[2].

Usage: python scripts/fetch-terrain.py   (needs Pillow: pip install pillow)
"""
import io
import json
import pathlib
import re
import struct
import urllib.request

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "terrain"
GRID = 256

IDS = {
    "AlBasrah": "albasrah", "Anvil": "anvil", "BlackCoast": "blackcoast", "Chora": "chora",
    "Fallujah": "fallujah", "FoolsRoad": "foolsroad", "GooseBay": "goosebay", "Gorodok": "gorodok",
    "Harju": "harju", "Jensen": "jensen", "Kamdesh": "kamdesh", "Kohat": "kohat", "Kokan": "kokan",
    "Lashkar": "lashkar", "Logar": "logar", "Manicouagan": "manicouagan", "Mestia": "mestia",
    "Mutaha": "mutaha", "Narva": "narva", "Pacific": "pacific", "Sanxian": "sanxian",
    "Skorpo": "skorpo", "Sumari": "sumari", "Tallil": "tallil", "Yehorivka": "yehorivka",
}


def landscape_scales():
    """Reads each map's vertical landscape scale from the vendored squadcalc map table."""
    src = (ROOT / "scripts" / "squadcalc-maps.js").read_text(encoding="utf8")
    scales = {}
    for block in re.split(r"\n\s*\{", src):
        name = re.search(r'name:\s*"([A-Za-z_]+)"', block)
        scale = re.search(r"landscapeScale:\s*\[\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\]", block)
        if name and scale and name.group(1) not in scales:
            scales[name.group(1)] = float(scale.group(1))
    return scales


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    scales = landscape_scales()
    meta = {}
    for name, mid in IDS.items():
        z = scales.get(name)
        if z is None:
            print(f"{mid}: no landscape scale, skipped")
            continue
        url = f"https://squadcalc.app/api/img/maps/{mid}/heightmap.png"
        try:
            with urllib.request.urlopen(url) as resp:
                img = Image.open(io.BytesIO(resp.read())).convert("RGB")
        except Exception as exc:  # some maps have no heightmap
            print(f"{mid}: heightmap unavailable ({exc}), skipped")
            continue
        w, h = img.size
        px = img.load()
        data = bytearray()
        hi = 0
        for gy in range(GRID):
            for gx in range(GRID):
                # Average a small block so the grid isn't aliased.
                x0, y0 = int(gx * w / GRID), int(gy * h / GRID)
                x1, y1 = max(x0 + 1, int((gx + 1) * w / GRID)), max(y0 + 1, int((gy + 1) * h / GRID))
                total, n = 0.0, 0
                for sy in range(y0, y1, max(1, (y1 - y0) // 3)):
                    for sx in range(x0, x1, max(1, (x1 - x0) // 3)):
                        r, _, b = px[sx, sy]
                        total += (255 + r - b) * z
                        n += 1
                dm = int(round(total / n * 10))
                hi = max(hi, dm)
                data += struct.pack("<H", max(0, min(65535, dm)))
        (OUT / f"{mid}.bin").write_bytes(bytes(data))
        meta[mid] = {"grid": GRID, "max": round(hi / 10, 1)}
        print(f"{mid}: {w}x{h} -> {GRID}x{GRID}, relief up to {hi / 10:.0f} m")
    (OUT / "index.json").write_text(json.dumps(meta))


if __name__ == "__main__":
    main()
