"""Build card-comparison.png from the evidence in this directory.

Run from this directory: python3 -I compose-comparison.py
Top row: the official card's dish (enlarged), the before and after models at the harness card angle (30 degrees),
and the after model at a 30 degree camera next to the card (after-card-angle.png). Bottom row: the own plate in
the real scene, before and after, at table scale (2x).
"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
REFERENCE = HERE.parents[2] / "public" / "assets" / "reference" / "eel.png"
BG = (238, 229, 208)


def fit(image: Image.Image, height: int) -> Image.Image:
    return image.resize((round(image.width * height / image.height), height), Image.LANCZOS)


def main() -> None:
    card = Image.open(REFERENCE).convert("RGB").crop((40, 95, 165, 215))
    before = Image.open(HERE / "before-views.png").convert("RGB").crop((489, 40, 759, 300))
    after = Image.open(HERE / "after-views.png").convert("RGB").crop((489, 40, 759, 300))
    big = Image.open(HERE / "after-card-angle.png").convert("RGB").crop((580, 60, 1220, 470))
    scene_box = (480, 500, 960, 640)
    scene_before = Image.open(HERE / "before-scene.png").convert("RGB").crop(scene_box)
    scene_after = Image.open(HERE / "after-scene.png").convert("RGB").crop(scene_box)

    top_h = 330
    top = [("Official card (enlarged)", fit(card, top_h)), ("Before, card angle", fit(before, top_h)),
           ("After, card angle", fit(after, top_h)), ("After, 30 degree camera", fit(big, top_h))]
    bottom = [("Before, own plate in the scene (2x)", fit(scene_before, 280)), ("After, own plate in the scene (2x)", fit(scene_after, 280))]
    pad, label = 12, 22
    width = max(sum(i.width for _, i in top) + pad * (len(top) + 1), sum(i.width for _, i in bottom) + pad * (len(bottom) + 1))
    height = pad * 3 + label * 2 + top_h + 280
    sheet = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(sheet)
    for row, (items, y) in enumerate(((top, pad), (bottom, pad * 2 + label + top_h))):
        x = pad
        for text, image in items:
            draw.text((x, y), text, fill=(59, 50, 39))
            sheet.paste(image, (x, y + label))
            x += image.width + pad
    sheet.save(HERE / "card-comparison.png")
    print("card-comparison.png", sheet.size)


if __name__ == "__main__":
    main()
