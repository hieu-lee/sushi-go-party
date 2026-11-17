"""Extract transparent menu thumbnails from the browser-rendered model atlas."""
import argparse
import json
from pathlib import Path
from PIL import Image

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('atlas', type=Path)
parser.add_argument('manifest', type=Path)
parser.add_argument('--out', type=Path, default=Path('public/icons'))
args = parser.parse_args()
manifest = json.loads(args.manifest.read_text())
image = Image.open(args.atlas).convert('RGBA')
if image.getextrema()[3][0] != 0:
    parser.error('Expected a transparent canvas PNG exported with toDataURL, not a page screenshot.')
width, height = manifest['cell']['width'], manifest['cell']['height']
args.out.mkdir(parents=True, exist_ok=True)
for index, entry in enumerate(manifest['entries']):
    x = index % manifest['columns'] * width
    y = index // manifest['columns'] * height
    tile = image.crop((x, y, x + width, y + height))
    tile.save(args.out / f"{entry['file']}.png", optimize=True)
print(f"Saved {len(manifest['entries'])} model thumbnails to {args.out}")
