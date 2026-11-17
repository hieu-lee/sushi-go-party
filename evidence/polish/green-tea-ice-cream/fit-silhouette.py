#!/usr/bin/env python3
"""Compare the bowl, the matcha scoops, the pink blossom and the spoon in a card-mode harness screenshot with the card.

The harness card mode (harness.html?mode=card) renders the model with an orthographic camera registered on the card's
bowl rim, at the crop's own size (700 by 580), beside the crop. This script splits the screenshot, thresholds the cream
bowl, the green scoops, the pink blossom and petal, and the brown spoon in both halves, prints each overlap
(intersection over union), bounding boxes and median colours, the per-row extents of the bowl, and writes an overlay:
the model render with the card's outlines drawn on top (bowl yellow, scoops cyan, pink magenta, spoon orange).

Usage: python3 -P evidence/polish/green-tea-ice-cream/fit-silhouette.py <card-mode screenshot> <overlay output>
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

W, H = 700, 580
LABEL = (230, 26)
SPOON_BOX = (420, 60, 580, 320)  # x0, y0, x1, y1


def close(mask: np.ndarray, size: int = 7) -> np.ndarray:
    image = Image.fromarray(mask.astype(np.uint8) * 255)
    image = image.filter(ImageFilter.MaxFilter(size)).filter(ImageFilter.MinFilter(size))
    return np.asarray(image) > 127


def masks(image: Image.Image) -> dict[str, np.ndarray]:
    a = np.asarray(image.convert("RGB")).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    green = (g > 100) & (g - b > 60) & (g >= r - 10) & (r > 0.45 * g)
    pink = (r > 180) & (r - g > 55) & (b > 0.5 * r) & (b > g)
    brown = (r > 90) & (r - b > 60) & (g < 0.78 * r) & (g > 0.5 * r) & ~pink & (b < 0.6 * r)
    cream = (r > 185) & (g > 180) & (b > 120) & (r - b < 85) & (r - b > 14) & (g > b + 10) & ~green
    # Close small gaps (face ink, cheeks, highlights) so each mask is a silhouette.
    green = close(green)
    pink = close(pink, 5)
    brown = close(brown, 5) & ~green
    out = {"bowl": close(cream, 9) & ~green & ~pink & ~brown, "scoops": green, "pink": pink, "spoon": brown}
    for mask in out.values():
        mask[:LABEL[1], :LABEL[0]] = False  # the harness's text label in each half's top-left corner
    # The cheeks share the spoon's red-brown, so the spoon is only looked for around the spoon.
    region = np.zeros_like(brown)
    region[SPOON_BOX[1]:SPOON_BOX[3], SPOON_BOX[0]:SPOON_BOX[2]] = True
    out["spoon"] &= region
    return out


def iou(a: np.ndarray, b: np.ndarray) -> float:
    return float((a & b).sum() / max((a | b).sum(), 1))


def bbox(mask: np.ndarray) -> tuple[int, int, int, int] | None:
    ys, xs = np.nonzero(mask)
    return (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())) if len(xs) else None


def median_colour(image: Image.Image, mask: np.ndarray) -> str:
    a = np.asarray(image.convert("RGB"))[mask]
    return "#%02x%02x%02x" % tuple(int(v) for v in np.median(a, axis=0)) if len(a) else "none"


def main() -> None:
    shot = Image.open(sys.argv[1]).convert("RGB")
    card, model = shot.crop((0, 0, W, H)), shot.crop((W, 0, 2 * W, H))
    cm, mm = masks(card), masks(model)
    for name in cm:
        print(f"{name:7s} IoU={iou(cm[name], mm[name]):.3f}  card bbox={bbox(cm[name])}  model bbox={bbox(mm[name])}"
              f"  colour card={median_colour(card, cm[name])} model={median_colour(model, mm[name])}")
    union = lambda m: m["bowl"] | m["scoops"] | m["pink"] | m["spoon"]  # noqa: E731
    print(f"whole   IoU={iou(union(cm), union(mm)):.3f}")
    box = bbox(union(cm))
    for y in range(box[1], box[3], 20) if box else range(0):
        c, m = np.nonzero(union(cm)[y])[0], np.nonzero(union(mm)[y])[0]
        fmt = lambda xs: f"{xs.min():3d}-{xs.max():3d}" if len(xs) else "   -   "  # noqa: E731
        print(f"row {y:3d}: card {fmt(c)}  model {fmt(m)}")
    overlay = np.asarray(model).copy()
    colours = {"bowl": (255, 230, 0), "scoops": (0, 230, 255), "pink": (255, 0, 200), "spoon": (255, 120, 0)}
    for name, colour in colours.items():
        mask = cm[name]
        edge = mask & ~np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.MinFilter(3))).astype(bool)
        overlay[edge] = colour
    Image.fromarray(overlay).save(Path(sys.argv[2]))


if __name__ == "__main__":
    main()
