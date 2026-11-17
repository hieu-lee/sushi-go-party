#!/usr/bin/env python3
"""Compose card-comparison.png from the official crop and the before/after harness and scene screenshots.

Usage (from this directory): python3 -I compose-comparison.py
Inputs: ../../../public/assets/reference/temaki.png, before-views.png, after-views.png (harness.html at 1860x980),
before-scene.png, after-scene.png (scene.html at 1440x900).
"""
from PIL import Image, ImageDraw, ImageFont

CARD_ANGLE_CELL = (219 + 270, 12, 219 + 540, 312)  # second harness column, high-detail row
SCENE_BOX = (420, 340, 1000, 640)  # own tray and plate in the seated view
H = 600


def main() -> None:
    crop = Image.open('../../../public/assets/reference/temaki.png').convert('RGB')
    cell = lambda name: Image.open(name).convert('RGB').crop(CARD_ANGLE_CELL).resize((540, 600), Image.LANCZOS)
    scene = lambda name: Image.open(name).convert('RGB').crop(SCENE_BOX).resize((870, 450), Image.LANCZOS)
    card = crop.resize((int(crop.width * H / crop.height), H), Image.LANCZOS)
    out = Image.new('RGB', (1770, H + 450 + 90), '#eee5d0')
    draw = ImageDraw.Draw(out)
    try:
        font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 22)
    except OSError:
        font = ImageFont.load_default()
    x = 10
    for image, label in ((card, 'Official card crop'), (cell('before-views.png'), 'Before (card angle, 30 deg)'), (cell('after-views.png'), 'After (card angle, 30 deg)')):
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
