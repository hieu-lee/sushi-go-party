#!/usr/bin/env python3
"""Rebuild the wasabi comparison sheets from the saved screenshots in this folder.

Usage: python3 -P evidence/polish/wasabi/compose-comparison.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
LABEL_BG = (238, 229, 208)
INK = (59, 50, 39)
CARD = (630, 490)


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
    # Card art beside the card-view renders (the right half of each card-compare shot is the model, at the crop's size).
    model = lambda name: load(name).crop((CARD[0], 0, 2 * CARD[0], CARD[1]))  # noqa: E731
    half = lambda image: image.resize((CARD[0] // 2, CARD[1] // 2), Image.LANCZOS)  # noqa: E731
    row([
        labelled(half(load("official-card-dish.png")), "official card art"),
        labelled(half(model("before-card-compare.png")), "before (high)"),
        labelled(half(model("after-card-compare.png")), "after (high)"),
        labelled(half(model("after-card-compare-low.png")), "after (low)"),
        labelled(half(load("after-silhouette-overlay.png")), "after, card outlines in cyan and yellow"),
    ]).save(HERE / "official-comparison.png")
    # Face close-up at the card view: card art and model.
    face = (160, 110, 470, 260)
    row([
        labelled(zoom("after-card-compare.png", face, 2), "official card art (face)"),
        labelled(zoom("after-card-compare.png", (face[0] + CARD[0], face[1], face[2] + CARD[0], face[3]), 2), "after (high)"),
        labelled(zoom("after-card-compare-low.png", (face[0] + CARD[0], face[1], face[2] + CARD[0], face[3]), 2), "after (low)"),
    ]).save(HERE / "face-comparison.png")
    # Table scale: the hand tray and the own plate, before and after.
    table = (570, 370, 1010, 650)
    column([
        labelled(zoom("before-table.png", table, 2), "before: hand tray (two wasabi, left) and own plate (wasabi, then a salmon nigiri stacked on a wasabi)"),
        labelled(zoom("after-table.png", table, 2), "after"),
    ]).save(HERE / "table-zoom-compare.png")
    # Six seats: opponent 2's plate (low detail), a wasabi and a salmon nigiri stacked on a wasabi.
    opponent = (120, 140, 560, 260)
    column([
        labelled(zoom("before-table-6p.png", opponent, 2.5), "before: opponent 2 plate, six seats"),
        labelled(zoom("after-table-6p.png", opponent, 2.5), "after"),
    ]).save(HERE / "table-6p-opponent-zoom.png")
    # A salmon nigiri stacked on the wasabi, seen from the front, the side and the back.
    cells = {"front": (0, 0), "side +x": (960, 0), "back": (0, 300)}
    stack = lambda name: row([labelled(zoom(name, (x, y, x + 320, y + 300), 1), view) for view, (x, y) in cells.items()])  # noqa: E731
    column([
        labelled(stack("before-stack-views-high.png"), "before: salmon nigiri stacked the way the scene stacks it"),
        labelled(stack("after-stack-views-high.png"), "after"),
    ]).save(HERE / "stack-compare.png")


if __name__ == "__main__":
    main()
