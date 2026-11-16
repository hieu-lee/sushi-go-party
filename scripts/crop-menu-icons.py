"""Extract transparent menu thumbnails from the browser-rendered model atlas."""
import argparse
import json
from collections import Counter
from pathlib import Path
from PIL import Image

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('atlas', type=Path)
parser.add_argument('manifest', type=Path)
parser.add_argument('--out', type=Path, default=Path('public/icons'))
args = parser.parse_args()
manifest = json.loads(args.manifest.read_text())
image = Image.open(args.atlas).convert('RGB')
width, height = manifest['cell']['width'], manifest['cell']['height']
background = Counter(image.get_flattened_data()).most_common(1)[0][0]
args.out.mkdir(parents=True, exist_ok=True)
for index, entry in enumerate(manifest['entries']):
    x = index % manifest['columns'] * width
    y = index // manifest['columns'] * height
    tile = image.crop((x, y, x + width, y + height)).convert('RGBA')
    tile.putdata([
        (r, g, b, 0 if max(abs(r-background[0]), abs(g-background[1]), abs(b-background[2])) < 6 else 255)
        for r, g, b, _ in tile.get_flattened_data()
    ])
    tile.save(args.out / f"{entry['file']}.png", optimize=True)
print(f"Saved {len(manifest['entries'])} model thumbnails to {args.out}")
