#!/usr/bin/env python3
"""Compose the special order comparison sheets from the saved screenshots in this directory.

Usage: python3 -P evidence/polish/special-order/compose-comparison.py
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
    """Official card art, before, and after at high and low detail, all from the same raised card view."""
    w, h = CARD
    after_high = Image.open(HERE / 'after-card-compare.png').convert('RGB')
    after_low = Image.open(HERE / 'after-card-compare-low.png').convert('RGB')
    before = Image.open(HERE / 'before-card-compare.png').convert('RGB')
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
    """The hand tray and the own plate at table scale, before and after, enlarged 2x."""
    box = (500, 350, 1000, 650)
    before = Image.open(HERE / 'before-table.png').convert('RGB').crop(box)
    after = Image.open(HERE / 'after-table.png').convert('RGB').crop(box)
    w, h = before.width * 2, before.height * 2
    sheet = Image.new('RGB', (w * 2 + 12, h + 24), PAPER)
    sheet.paste(before.resize((w, h), Image.LANCZOS), (0, 24))
    sheet.paste(after.resize((w, h), Image.LANCZOS), (w + 12, 24))
    draw = ImageDraw.Draw(sheet)
    draw.text((6, 5), 'before', fill=INK)
    draw.text((w + 18, 5), 'after', fill=INK)
    sheet.save(HERE / 'table-zoom-compare.png')


def opponent_zoom():
    """Six-seat game: the low-detail special orders on opponent 2's board, before and after, enlarged 3x."""
    box = (120, 150, 520, 280)
    before = Image.open(HERE / 'before-table-6p.png').convert('RGB').crop(box)
    after = Image.open(HERE / 'after-table-6p.png').convert('RGB').crop(box)
    w, h = before.width * 3, before.height * 3
    sheet = Image.new('RGB', (w, 2 * h + 48), PAPER)
    draw = ImageDraw.Draw(sheet)
    draw.text((6, 5), 'before (opponent board, low detail)', fill=INK)
    sheet.paste(before.resize((w, h), Image.LANCZOS), (0, 24))
    draw.text((6, h + 29), 'after', fill=INK)
    sheet.paste(after.resize((w, h), Image.LANCZOS), (0, h + 48))
    sheet.save(HERE / 'table-6p-opponent-zoom.png')


if __name__ == '__main__':
    official_comparison()
    table_zoom()
    opponent_zoom()
