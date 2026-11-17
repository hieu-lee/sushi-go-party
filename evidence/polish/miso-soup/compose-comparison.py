#!/usr/bin/env python3
"""Compose the miso soup comparison sheets from the saved screenshots in this directory.

Usage: python3 -P evidence/polish/miso-soup/compose-comparison.py
Needs Pillow. Inputs are the before/after screenshots taken with harness.html and scene.html.
"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
PAPER = '#f3ead8'
INK = '#3b3227'
CARD = (540, 560)


def label(draw, x, y, text):
    draw.rectangle((x - 3, y - 2, x + 7 * len(text), y + 12), fill=PAPER)
    draw.text((x, y), text, fill=INK)


def official_comparison():
    """Official card art, before, and after at high and low detail, all at the card's viewing angle."""
    w, h = CARD
    after_high = Image.open(HERE / 'after-card-compare.png')
    after_low = Image.open(HERE / 'after-card-compare-low.png')
    before = Image.open(HERE / 'before-card-compare.png')
    panels = [
        (after_high.crop((0, 0, w, h)), 'official card art (rules PDF, 900 dpi)'),
        (before.crop((w, 0, 2 * w, h)), 'before (high detail)'),
        (after_high.crop((w, 0, 2 * w, h)), 'after (high detail)'),
        (after_low.crop((w, 0, 2 * w, h)), 'after (low detail)'),
    ]
    sheet = Image.new('RGB', (2 * w + 12, 2 * h + 12), PAPER)
    draw = ImageDraw.Draw(sheet)
    for i, (panel, text) in enumerate(panels):
        x, y = (i % 2) * (w + 12), (i // 2) * (h + 12)
        sheet.paste(panel, (x, y))
        label(draw, x + 6, y + h - 22, text)
    sheet.save(HERE / 'official-comparison.png')


def table_zoom():
    """The own plate and hand tray at table scale, before and after, enlarged 2x."""
    box = (500, 360, 1000, 650)
    before = Image.open(HERE / 'before-table.png').crop(box)
    after = Image.open(HERE / 'after-table.png').crop(box)
    w, h = before.width * 2, before.height * 2
    sheet = Image.new('RGB', (w * 2 + 12, h + 24), PAPER)
    sheet.paste(before.resize((w, h), Image.LANCZOS), (0, 24))
    sheet.paste(after.resize((w, h), Image.LANCZOS), (w + 12, 24))
    draw = ImageDraw.Draw(sheet)
    draw.text((6, 5), 'before', fill=INK)
    draw.text((w + 18, 5), 'after', fill=INK)
    sheet.save(HERE / 'table-zoom-compare.png')


def opponent_zoom():
    """Opponent plates 2, 4 and 3 in the six-seat game (low detail), before and after."""
    before = Image.open(HERE / 'before-table-6p.png')
    after = Image.open(HERE / 'after-table-6p.png')
    rows = []
    for box, scale in [((200, 180, 400, 225), 4), ((1200, 180, 1400, 225), 4), ((730, 172, 870, 198), 5)]:
        a, b = before.crop(box), after.crop(box)
        size = (a.width * scale, a.height * scale)
        rows.append((a.resize(size, Image.LANCZOS), b.resize(size, Image.LANCZOS)))
    w = max(a.width for a, _ in rows)
    h = sum(a.height for a, _ in rows) + 24 + 8 * len(rows)
    sheet = Image.new('RGB', (w * 2 + 12, h), PAPER)
    draw = ImageDraw.Draw(sheet)
    draw.text((6, 5), 'before (opponent plates, low detail)', fill=INK)
    draw.text((w + 18, 5), 'after', fill=INK)
    y = 24
    for a, b in rows:
        sheet.paste(a, (0, y))
        sheet.paste(b, (w + 12, y))
        y += a.height + 8
    sheet.save(HERE / 'table-6p-opponent-zoom.png')


if __name__ == '__main__':
    official_comparison()
    table_zoom()
    opponent_zoom()
