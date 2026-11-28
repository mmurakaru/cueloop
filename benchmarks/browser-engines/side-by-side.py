"""Compose <name>-chrome.png and <name>-wpe.png pairs into labelled side-by-side
images with a difference panel, and print how many pixels differ.

    python3 benchmarks/browser-engines/side-by-side.py SHOTS_DIR OUT_DIR
"""
import sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFont

shots, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
font = ImageFont.load_default(size=22)

for chrome_path in sorted(shots.glob("*-chrome.png")):
    name = chrome_path.name[: -len("-chrome.png")]
    wpe_path = shots / f"{name}-wpe.png"
    if not wpe_path.exists():
        continue
    background = (255, 255, 255) if "dark" not in name else (22, 25, 31)
    panels = []
    for path in (chrome_path, wpe_path):
        image = Image.open(path).convert("RGBA")
        flat = Image.new("RGBA", image.size, background + (255,))
        flat.alpha_composite(image)
        panels.append(flat.convert("RGB"))
    a, b = panels
    if a.size != b.size:
        b = b.resize(a.size)
    difference = ImageChops.difference(a, b).convert("L")
    changed = sum(1 for value in difference.getdata() if value > 24)
    ratio = changed / (a.width * a.height)
    heat = Image.merge("RGB", (difference.point(lambda v: 255 if v > 24 else 0), Image.new("L", a.size, 0), Image.new("L", a.size, 0)))
    heat = Image.blend(a.convert("L").convert("RGB"), heat, 0.6)
    label_height = 40
    canvas = Image.new("RGB", (a.width * 3 + 40, a.height + label_height), (240, 240, 240))
    draw = ImageDraw.Draw(canvas)
    for index, (panel, label) in enumerate(((a, "Chrome adapter"), (b, "WPE adapter (WPE WebKit 2.54.3)"), (heat, f"pixels differing: {ratio:.1%}"))):
        x = index * (a.width + 20)
        canvas.paste(panel, (x, label_height))
        draw.text((x + 8, 8), label, fill=(20, 20, 20), font=font)
    canvas.save(out / f"compare-{name}.png", optimize=True)
    print(f"{name}\t{ratio:.4f}")
