#!/usr/bin/env python3
"""Compare the spoon's red silhouette in a card-mode harness screenshot with the official card art.

The harness card mode (harness.html?mode=card) renders the model with an orthographic camera registered on the
card's black plate, at the crop's own size (710 by 650), beside the crop. This script splits the screenshot,
thresholds the red ceramic in both halves, prints the overlap (intersection over union), the bounding boxes and
the centroids, and writes an overlay: the model render with the card's silhouette outline drawn on top.

Usage: python3 -P evidence/polish/spoon/fit-silhouette.py <card-mode screenshot> <overlay output>
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

W, H = 710, 650


def red_mask(image: Image.Image) -> Image.Image:
    r, g, b = image.convert("RGB").split()
    out = Image.new("L", image.size)
    rp, gp, bp, op = r.load(), g.load(), b.load(), out.load()
    for y in range(image.height):
        for x in range(image.width):
            rv, gv, bv = rp[x, y], gp[x, y], bp[x, y]
            op[x, y] = 255 if rv > 110 and rv > 1.7 * gv + 20 and rv > 1.5 * bv + 15 else 0
    # Close small gaps (face ink, highlights) so the mask is the silhouette.
    return out.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.MinFilter(7))


def stats(mask: Image.Image) -> tuple[tuple[int, int, int, int] | None, tuple[float, float], int]:
    px = mask.load()
    n = sx = sy = 0
    for y in range(mask.height):
        for x in range(mask.width):
            if px[x, y]:
                n += 1
                sx += x
                sy += y
    return mask.getbbox(), (sx / max(n, 1), sy / max(n, 1)), n


def main() -> None:
    shot = Image.open(sys.argv[1]).convert("RGB")
    card = shot.crop((0, 0, W, H))
    model = shot.crop((W, 0, 2 * W, H))
    a, b = red_mask(card), red_mask(model)
    inter = stats(ImageChops.multiply(a, b))[2]
    union = stats(ImageChops.lighter(a, b))[2]
    for name, mask in (("card", a), ("model", b)):
        box, centroid, area = stats(mask)
        print(f"{name:6s} bbox={box} centroid=({centroid[0]:.0f}, {centroid[1]:.0f}) area={area}")
    print(f"IoU={inter / max(union, 1):.3f}")
    edge = ImageChops.subtract(a, a.filter(ImageFilter.MinFilter(3)))
    overlay = model.copy()
    overlay.paste((0, 230, 255), mask=edge)
    overlay.save(Path(sys.argv[2]))


if __name__ == "__main__":
    main()
