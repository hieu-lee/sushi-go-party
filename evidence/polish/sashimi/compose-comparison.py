#!/usr/bin/env python3
"""Compose card-comparison.png from the official crop and the before/after harness and scene screenshots.

Usage (from this directory): python3 -I compose-comparison.py
Inputs: ../../../public/assets/reference/sashimi.png, before-views.png, after-views.png (harness.html at 1860x980),
before-scene.png, after-scene.png (scene.html at 1440x900).
"""
from PIL import Image, ImageDraw, ImageFont

CARD_ANGLE_CELL = (219 + 270, 12, 219 + 540, 312)  # second harness column, high-detail row
CARD_ART = (52, 112, 166, 204)  # the plated slices on the official crop, without the corner icon and the title
SCENE_BOX = (420, 360, 1000, 640)  # own hand tray and own plate in the seated view
H = 600


def main() -> None:
    crop = Image.open('../../../public/assets/reference/sashimi.png').convert('RGB')
    cell = lambda name: Image.open(name).convert('RGB').crop(CARD_ANGLE_CELL).resize((540, 600), Image.LANCZOS)
    scene = lambda name: Image.open(name).convert('RGB').crop(SCENE_BOX).resize((870, 420), Image.LANCZOS)
    card = crop.resize((int(crop.width * H / crop.height), H), Image.LANCZOS)
    art = crop.crop(CARD_ART)
    art = art.resize((int(art.width * H / art.height), H), Image.LANCZOS)
    out = Image.new('RGB', (card.width + art.width + 2 * 540 + 50, H + 420 + 90), '#eee5d0')
    draw = ImageDraw.Draw(out)
    try:
        font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 22)
    except OSError:
        font = ImageFont.load_default()
    x = 10
    panels = ((card, 'Official card'), (art, 'Card dish, enlarged'), (cell('before-views.png'), 'Before (30 deg)'), (cell('after-views.png'), 'After (30 deg)'))
    for image, label in panels:
        out.paste(image, (x, 34))
        draw.text((x + 4, 6), label, fill='#3b3227', font=font)
        x += image.width + 10
    y = 34 + H + 20
    draw.text((14, y), 'Before: real SushiScene, table scale', fill='#3b3227', font=font)
    draw.text((894, y), 'After: real SushiScene, table scale', fill='#3b3227', font=font)
    out.paste(scene('before-scene.png'), (10, y + 28))
    out.paste(scene('after-scene.png'), (890, y + 28))
    out.save('card-comparison.png')


if __name__ == '__main__':
    main()
