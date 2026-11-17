#!/usr/bin/env python3
"""Trim the harness screenshots to their canvases and rebuild the fruit comparison sheets in this folder.

Usage: python3 -I evidence/polish/fruit/compose-comparison.py
The harness page is screenshotted at 1600 by 1700, larger than its canvas; trimming is idempotent.
"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
LABEL_BG = (238, 229, 208)
INK = (59, 50, 39)
CARD = (710, 550)

# Canvas size of each harness mode (harness.html): card is two crops side by side, variants 4 by 6 cells of 300 by 270,
# views 5 by 2 cells of 320 by 300, macros 4 by 2 cells of 360 by 320.
CANVAS = {"card": (2 * CARD[0], CARD[1]), "variants": (1200, 1620), "views": (1600, 600), "macros": (1440, 640)}


def load(name: str) -> Image.Image:
    return Image.open(HERE / name).convert("RGB")


def trim(name: str, mode: str) -> None:
    image = load(name)
    w, h = CANVAS[mode]
    if image.size != (w, h):
        image.crop((0, 0, w, h)).save(HERE / name)


def labelled(image: Image.Image, text: str) -> Image.Image:
    out = Image.new("RGB", (image.width, image.height + 22), LABEL_BG)
    out.paste(image, (0, 22))
    ImageDraw.Draw(out).text((6, 5), text, fill=INK)
    return out


def row(images: list[Image.Image], gap: int = 8) -> Image.Image:
    height = max(i.height for i in images)
    out = Image.new("RGB", (sum(i.width for i in images) + gap * (len(images) - 1), height), LABEL_BG)
    x = 0
    for image in images:
        out.paste(image, (x, 0))
        x += image.width + gap
    return out


def column(images: list[Image.Image], gap: int = 8) -> Image.Image:
    width = max(i.width for i in images)
    out = Image.new("RGB", (width, sum(i.height for i in images) + gap * (len(images) - 1)), LABEL_BG)
    y = 0
    for image in images:
        out.paste(image, (0, y))
        y += image.height + gap
    return out


def zoom(name: str, box: tuple[int, int, int, int], scale: float) -> Image.Image:
    crop = load(name).crop(box)
    return crop.resize((round(crop.width * scale), round(crop.height * scale)), Image.LANCZOS)


def main() -> None:
    for name in ["before-card-compare.png", "after-card-compare.png", "after-card-compare-v4.png", "after-card-compare-low.png"]:
        trim(name, "card")
    for name in ["before-variants-high.png", "before-variants-low.png", "after-variants-high.png", "after-variants-low.png"]:
        trim(name, "variants")
    for name in ["before-views-high.png", "before-views-low.png", "after-views-high.png", "after-views-low.png", "after-views-high-v0.png", "after-views-high-v2.png"]:
        trim(name, "views")
    for name in ["after-macros-high.png", "after-macros-high-v3.png", "after-macros-low.png"]:
        trim(name, "macros")

    # Card art beside the registered card-view renders (the right half of each card-compare shot is the model).
    model = lambda name: load(name).crop((CARD[0], 0, 2 * CARD[0], CARD[1]))  # noqa: E731
    half = lambda image: image.resize((CARD[0] // 2, CARD[1] // 2), Image.LANCZOS)  # noqa: E731
    icons = load("official-card-icons.png")
    column([
        row([
            labelled(half(load("official-card-dish.png")), "official card art (icons: watermelon + orange)"),
            labelled(half(model("before-card-compare.png")), "before, variant 3 (high)"),
            labelled(half(model("after-card-compare.png")), "after, variant 3 watermelon + orange (high)"),
            labelled(half(model("after-card-compare-low.png")), "after, variant 3 (low)"),
            labelled(half(model("after-card-compare-v4.png")), "after, variant 4 watermelon + pineapple"),
        ]),
        labelled(icons.resize((icons.width // 2, icons.height // 2), Image.LANCZOS), "the card's two fruit icons, top left and top right"),
    ]).save(HERE / "official-comparison.png")

    # Own plate and hand tray at table scale (2 seats, 1600 by 900), before and after.
    tray = (480, 360, 1240, 640)
    column([
        labelled(zoom("before-table.png", tray, 1.5), "before: hand tray (variants 0-5) and own plate (variants 3, 4, 2)"),
        labelled(zoom("after-table.png", tray, 1.5), "after"),
    ]).save(HERE / "table-zoom-compare.png")

    # Opponent plates (low detail) in the 6-seat table.
    left, right = (200, 165, 420, 225), (1210, 165, 1400, 225)
    column([
        labelled(row([zoom("before-table-6p.png", left, 3), zoom("before-table-6p.png", right, 3)]), "before: opponent plates 2 and 4 (low detail)"),
        labelled(row([zoom("after-table-6p.png", left, 3), zoom("after-table-6p.png", right, 3)]), "after"),
    ]).save(HERE / "table-6p-opponent-zoom.png")


if __name__ == "__main__":
    main()
