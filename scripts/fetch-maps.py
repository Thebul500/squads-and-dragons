"""Downloads each Squad basemap from squadcalc.app and re-encodes it as a smaller WebP in public/maps/.

Usage: python scripts/fetch-maps.py   (needs Pillow: pip install pillow)
"""
import io
import pathlib
import urllib.request

from PIL import Image

MAPS = [
    "albasrah", "anvil", "blackcoast", "chora", "fallujah", "foolsroad", "goosebay", "gorodok",
    "harju", "jensen", "kamdesh", "kohat", "kokan", "lashkar", "logar", "manicouagan", "mestia",
    "mutaha", "narva", "pacific", "sanxian", "skorpo", "sumari", "tallil", "yehorivka",
]
OUT = pathlib.Path(__file__).resolve().parent.parent / "public" / "maps"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name in MAPS:
        url = f"https://squadcalc.app/api/img/maps/{name}/basemap.webp"
        with urllib.request.urlopen(url) as resp:
            img = Image.open(io.BytesIO(resp.read())).convert("RGB")
        dest = OUT / f"{name}.webp"
        img.save(dest, "WEBP", quality=72, method=5)
        print(f"{name}: {img.size[0]}x{img.size[1]}, {dest.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
