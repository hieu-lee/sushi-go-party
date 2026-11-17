#!/usr/bin/env python3
"""Median colours of the card art and the registered model render in a card-compare screenshot.

Usage: python3 -I evidence/polish/fruit/sample-colours.py evidence/polish/fruit/after-card-compare.png
The screenshot is harness.html?mode=card: the 710 by 550 official crop on the left and the model on the right. Each
colour family is a hue, saturation and brightness range, so the card and the model are measured the same way.
"""
import sys

import numpy as np
from PIL import Image

W, H = 710, 550

FAMILIES = {
    "watermelon flesh (red)": lambda h, s, v: (s > 0.75) & ((h < 8) | (h > 350)) & (v > 0.45),
    "rind and crown (lime)": lambda h, s, v: (s > 0.6) & (h > 70) & (h < 110) & (v > 0.4),
    "orange peel": lambda h, s, v: (s > 0.75) & (h >= 18) & (h < 30) & (v > 0.6),
    "pineapple (yellow-orange)": lambda h, s, v: (s > 0.7) & (h >= 30) & (h < 45) & (v > 0.6),
    "plate (cream)": lambda h, s, v: (s < 0.22) & (s > 0.05) & (v > 0.85) & (h > 40) & (h < 75),
}


def hsv(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    f = rgb / 255.0
    mx, mn = f.max(-1), f.min(-1)
    d = mx - mn
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    h = np.zeros_like(mx)
    m = d > 1e-6
    hr = (mx == r) & m
    hg = (mx == g) & m & ~hr
    hb = m & ~hr & ~hg
    h[hr] = ((g - b)[hr] / d[hr]) % 6
    h[hg] = (b - r)[hg] / d[hg] + 2
    h[hb] = (r - g)[hb] / d[hb] + 4
    return h * 60, np.where(mx > 0, d / np.maximum(mx, 1e-6), 0), mx


def main() -> None:
    shot = np.asarray(Image.open(sys.argv[1]).convert("RGB").crop((0, 0, 2 * W, H))).astype(int)
    halves = {"card": shot[:, :W], "model": shot[:, W:]}
    for family, select in FAMILIES.items():
        cells = []
        for name, rgb in halves.items():
            mask = select(*hsv(rgb))
            median = np.median(rgb[mask], 0).astype(int) if mask.any() else None
            cells.append(f"{name} #{median[0]:02x}{median[1]:02x}{median[2]:02x} ({mask.sum()} px)" if median is not None else f"{name} none")
        print(f"{family:28s} " + "   ".join(cells))


if __name__ == "__main__":
    main()
