#!/usr/bin/env python3
"""Crop the official card illustrations out of the Gamewright rules PDF.

Usage: python3 -P scripts/build-assets-reference.py [references/official-rules.pdf] [public/assets/reference]

Source: Sushi Go Party! rules, Gamewright (https://gamewright.com/pdfs/Rules/SushiGoPartyTM-RULES.pdf).
Game design Phil Walker-Harding, illustration Nan Rangsima. Reference art only; credited in docs/art-result.md.
Needs PyMuPDF (`fitz`).
"""
import sys
from pathlib import Path

import fitz

# (page index, card left x, card top y) in PDF points -> dish key. One card per dish family (card guide pages).
CARDS = {
    "nigiri": (4, 28, 62), "maki-roll": (4, 28, 188), "temaki": (4, 28, 381), "uramaki": (4, 439, 10),
    "dumpling": (5, 27, 6), "edamame": (5, 27, 121), "eel": (5, 27, 277), "onigiri": (5, 27, 393),
    "miso-soup": (5, 438, 7), "sashimi": (5, 438, 195), "tempura": (5, 438, 312), "tofu": (5, 438, 430),
    "chopsticks": (6, 29, 7), "menu": (6, 29, 203), "soy-sauce": (6, 29, 356), "spoon": (6, 439, 4),
    "special-order": (7, 29, 9), "takeout-box": (7, 438, 10), "tea": (7, 438, 198), "wasabi": (7, 438, 331),
    "green-tea-ice-cream": (8, 31, 8), "pudding": (8, 31, 224), "fruit": (8, 213, 8),
}
CARD_W, CARD_H = 97, 134


def main() -> None:
    pdf = Path(sys.argv[1] if len(sys.argv) > 1 else "references/official-rules.pdf")
    out = Path(sys.argv[2] if len(sys.argv) > 2 else "public/assets/reference")
    out.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(pdf)
    for key, (page, x, y) in CARDS.items():
        # Find the exact card frame image nearest the expected corner so the crop is pixel-aligned.
        rects = [fitz.Rect(i["bbox"]) for i in doc[page].get_image_info()]
        frame = min((r for r in rects if 95 < r.width < 100 and 130 < r.height < 140),
                    key=lambda r: abs(r.x0 - x) + abs(r.y0 - y))
        if abs(frame.x0 - x) + abs(frame.y0 - y) > 3:
            raise SystemExit(f"{key}: card frame not found on page {page}")
        doc[page].get_pixmap(clip=frame, dpi=144).save(out / f"{key}.png")
        print(f"{key}.png")


if __name__ == "__main__":
    main()
