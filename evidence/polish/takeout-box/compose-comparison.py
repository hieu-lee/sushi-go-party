#!/usr/bin/env python3
"""Rebuild the takeout box comparison sheets from the saved screenshots in this folder.

Usage: python3 -P evidence/polish/takeout-box/compose-comparison.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
LABEL_BG = (238, 229, 208)
INK = (59, 50, 39)


def load(name: str) -> Image.Image:
    return Image.open(HERE / name).convert("RGB")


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
    # Card art beside the card-angle renders. Each card-compare shot is 1360 by 470: card on the left, model on the right.
    model = lambda name: load(name).crop((680, 0, 1360, 470))  # noqa: E731
    column([
        row([labelled(load("official-card-dish.png"), "official card art"), labelled(model("before-card-compare.png"), "before (high)")]),
        row([labelled(model("after-card-compare.png"), "after (high)"), labelled(model("after-card-compare-low.png"), "after (low)")]),
    ]).save(HERE / "official-comparison.png")

    # Own plate (two takeout boxes and two face-down cards) and the hand tray, 1600 by 900 with two seats.
    plate, tray = (440, 500, 1140, 700), (540, 370, 1080, 500)
    column([
        row([labelled(zoom("before-table.png", plate, 1.4), "before: own plate"), labelled(zoom("after-table.png", plate, 1.4), "after: own plate")]),
        row([labelled(zoom("before-table.png", tray, 1.8), "before: hand tray"), labelled(zoom("after-table.png", tray, 1.8), "after: hand tray")]),
    ]).save(HERE / "table-zoom-compare.png")

    # Far opponent plates with six seats use low detail.
    left, right = (130, 165, 420, 240), (1180, 165, 1470, 240)
    column([
        row([labelled(zoom("before-table-6p.png", left, 2.5), "before: opponent 2"), labelled(zoom("after-table-6p.png", left, 2.5), "after: opponent 2")]),
        row([labelled(zoom("before-table-6p.png", right, 2.5), "before: opponent 4"), labelled(zoom("after-table-6p.png", right, 2.5), "after: opponent 4")]),
    ]).save(HERE / "table-6p-opponent-zoom.png")

    # Face-down card: front, card angle and table camera cells of the views sheets (300 by 340 cells, five columns).
    cells = [(0, 0), (300, 0), (900, 340)]
    cell = lambda name, x, y: load(name).crop((x, y, x + 300, y + 340))  # noqa: E731
    column([
        labelled(row([cell("before-flipped-views-high.png", x, y) for x, y in cells]), "before: face-down card (front, card angle, table camera)"),
        labelled(row([cell("after-flipped-views-high.png", x, y) for x, y in cells]), "after: face-down card (front, card angle, table camera)"),
    ]).save(HERE / "flipped-comparison.png")


if __name__ == "__main__":
    main()
