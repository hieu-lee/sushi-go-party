#!/usr/bin/env python3
"""Rebuild the chopsticks comparison sheets from the saved screenshots in this folder.

Usage: python3 -P evidence/polish/chopsticks/compose-comparison.py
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
    # Card art beside the card-angle renders (the right half of each card-compare shot is the model).
    card = load("official-card-dish.png").resize((450, 660), Image.LANCZOS)
    model = lambda name: load(name).crop((450, 0, 900, 660))  # noqa: E731
    row([
        labelled(card, "official card art"),
        labelled(model("before-card-compare.png"), "before (high)"),
        labelled(model("after-card-compare.png"), "after (high)"),
        labelled(model("after-card-compare-low.png"), "after (low)"),
    ]).save(HERE / "official-comparison.png")

    # Own plate and hand tray at table scale, 1600 by 900 with two seats.
    plate, tray = (520, 430, 800, 630), (630, 320, 770, 490)
    column([
        row([labelled(zoom("before-table.png", plate, 2.5), "before: own plate"), labelled(zoom("after-table.png", plate, 2.5), "after: own plate")]),
        row([labelled(zoom("before-table.png", tray, 3), "before: hand tray"), labelled(zoom("after-table.png", tray, 3), "after: hand tray")]),
    ]).save(HERE / "table-zoom-compare.png")

    # Far opponent plates with six seats use low detail.
    left, right = (130, 165, 420, 240), (1180, 165, 1470, 240)
    column([
        row([labelled(zoom("before-table-6p.png", left, 2.5), "before: opponent 2"), labelled(zoom("after-table-6p.png", left, 2.5), "after: opponent 2")]),
        row([labelled(zoom("before-table-6p.png", right, 2.5), "before: opponent 4"), labelled(zoom("after-table-6p.png", right, 2.5), "after: opponent 4")]),
    ]).save(HERE / "table-6p-opponent-zoom.png")

    # Closed dome over a 10-card hand of chopsticks: both models' tips show through at the outer slots.
    dome = (440, 300, 1160, 500)
    column([
        labelled(zoom("before-table-covered-full-hand.png", dome, 1.25), "before: closed dome, 10 chopsticks in hand"),
        labelled(zoom("after-table-covered-full-hand.png", dome, 1.25), "after: closed dome, 10 chopsticks in hand"),
    ]).save(HERE / "dome-compare.png")


if __name__ == "__main__":
    main()
