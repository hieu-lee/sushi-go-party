"""Compose the soy sauce comparison sheets from the saved evidence screenshots.

Run from the repository root: python3 evidence/polish/soy-sauce/compose-comparison.py
official-card-pdf.png is page 7 of references/official-rules.pdf rendered at 900 dpi (PyMuPDF) and cropped to the card.
"""
from PIL import Image, ImageDraw

D = 'evidence/polish/soy-sauce/'


def load(name, box=None):
    im = Image.open(name).convert('RGB')
    im.load()
    return im.crop(box).copy() if box else im


def fit(im, h):
    return im.resize((round(im.width * h / im.height), h), Image.LANCZOS)


def sheet(rows, path, pad=16, bg=(233, 228, 218)):
    """rows: list of lists of (label, image); every image in a row is scaled to the row's height."""
    width = max(sum(im.width for _, im in row) + pad * (len(row) + 1) for row in rows)
    height = sum(row[0][1].height + pad + 22 for row in rows) + pad
    out = Image.new('RGB', (width, height), bg)
    draw = ImageDraw.Draw(out)
    y = pad
    for row in rows:
        x = pad
        for label, im in row:
            draw.text((x, y), label, fill=(40, 40, 40))
            out.paste(im, (x, y + 18))
            x += im.width + pad
        y += row[0][1].height + 22 + pad
    out.save(path)


H = 520
card = fit(load(D + 'official-card-pdf.png'), H)
crop = fit(load('public/assets/reference/soy-sauce.png'), H)
after = load(D + 'after-card-compare.png')
render_high = fit(after.crop((560, 110, 1010, 800)), H)
render_low = fit(after.crop((1080, 110, 1530, 800)), H)
before = fit(load(D + 'before-card-compare.png').crop((560, 60, 1010, 820)), H)
sheet([[('Official card (rules PDF, page 7)', card), ('Official crop', crop), ('Before (card angle)', before),
        ('After, high detail (card angle)', render_high), ('After, low detail', render_low)]], D + 'comparison.png')

# Same table regions before and after: the own plate and the hand tray (2 seats), and far opponent plates (6 seats).
Z = 3
plate = (450, 480, 860, 640)
tray = (630, 350, 760, 480)
rows = []
for label, name in (('Before', 'before-table.png'), ('After', 'after-table.png')):
    t = load(D + name)
    p = t.crop(plate)
    r = t.crop(tray)
    rows.append([(f'{label}: own plate', p.resize((p.width * Z, p.height * Z), Image.LANCZOS)),
                 (f'{label}: hand tray', fit(r, p.height * Z))])
sheet(rows, D + 'table-zoom-compare.png')

opp_left = (200, 160, 380, 230)
opp_right = (1220, 160, 1400, 230)
rows = []
for label, name in (('Before', 'before-table-6p.png'), ('After', 'after-table-6p.png')):
    t = load(D + name)
    rows.append([(f'{label}: seat 2 plate (low detail)', t.crop(opp_left).resize((180 * 4, 70 * 4), Image.LANCZOS)),
                 (f'{label}: seat 4 plate (low detail)', t.crop(opp_right).resize((180 * 4, 70 * 4), Image.LANCZOS))])
sheet(rows, D + 'table-6p-opponent-zoom.png')
