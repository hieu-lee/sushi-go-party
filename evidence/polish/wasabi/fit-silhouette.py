#!/usr/bin/env python3
"""Compare the wasabi paste and the pink plate in a card-mode harness screenshot with the official card art.

The harness card mode (harness.html?mode=card) renders the model with an orthographic camera registered on the
card's pink plate, at the crop's own size (630 by 490), beside the crop. This script splits the screenshot,
thresholds the green paste and the pink plate in both halves, prints each overlap (intersection over union), the
bounding boxes and the per-row widths of the paste, samples mean colours, and writes an overlay: the model render
with the card's paste outline (cyan) and plate outline (yellow) drawn on top.

Usage: python3 -P evidence/polish/wasabi/fit-silhouette.py <card-mode screenshot> <overlay output>
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

W, H = 630, 490


def close(mask: np.ndarray, size: int = 7) -> np.ndarray:
    image = Image.fromarray(mask.astype(np.uint8) * 255)
    image = image.filter(ImageFilter.MaxFilter(size)).filter(ImageFilter.MinFilter(size))
    return np.asarray(image) > 127


def masks(image: Image.Image) -> tuple[np.ndarray, np.ndarray]:
    a = np.asarray(image.convert("RGB")).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    green = (g > 90) & (g - b > 60) & (r < g + 30) & (r > 0.55 * g)
    pink = (r > 170) & (r - g > 70) & (b > 0.45 * r)
    # Close small gaps (face ink, cheeks, highlights) so each mask is a silhouette; the plate excludes the paste.
    green = close(green)
    return green, close(pink) & ~green


def iou(a: np.ndarray, b: np.ndarray) -> float:
    return float((a & b).sum() / max((a | b).sum(), 1))


def bbox(mask: np.ndarray) -> tuple[int, int, int, int] | None:
    ys, xs = np.nonzero(mask)
    return (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())) if len(xs) else None


def mean_colour(image: Image.Image, mask: np.ndarray) -> str:
    a = np.asarray(image.convert("RGB"))[mask]
    return "#%02x%02x%02x" % tuple(int(v) for v in np.median(a, axis=0)) if len(a) else "none"


def main() -> None:
    shot = Image.open(sys.argv[1]).convert("RGB")
    card, model = shot.crop((0, 0, W, H)), shot.crop((W, 0, 2 * W, H))
    (cg, cp), (mg, mp) = masks(card), masks(model)
    print(f"paste IoU={iou(cg, mg):.3f}  card bbox={bbox(cg)}  model bbox={bbox(mg)}")
    print(f"plate IoU={iou(cp, mp):.3f}  card bbox={bbox(cp)}  model bbox={bbox(mp)}")
    print(f"paste colour card={mean_colour(card, cg)} model={mean_colour(model, mg)}")
    print(f"plate colour card={mean_colour(card, cp)} model={mean_colour(model, mp)}")
    box = bbox(cg)
    rows = range(box[1], box[3], 20) if box else range(0)
    for y in rows:
        c, m = np.nonzero(cg[y])[0], np.nonzero(mg[y])[0]
        fmt = lambda xs: f"{xs.min():3d}-{xs.max():3d}" if len(xs) else "   -   "  # noqa: E731
        print(f"row {y:3d}: card {fmt(c)}  model {fmt(m)}")
    overlay = np.asarray(model).copy()
    for mask, colour in ((cg, (0, 230, 255)), (cp, (255, 230, 0))):
        edge = mask & ~np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.MinFilter(3))).astype(bool)
        overlay[edge] = colour
    Image.fromarray(overlay).save(Path(sys.argv[2]))


if __name__ == "__main__":
    main()
