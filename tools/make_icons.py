"""Bobo Hub: draw PNG app icons (blue->pink gradient + Bobo face) with Pillow.
Usage: python3 tools/make_icons.py <icons-dir>"""
import sys
from PIL import Image, ImageDraw

def lerp(a, b, t): return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))
STOPS = [(0, (37, 99, 235)), (.5, (56, 189, 248)), (1, (236, 72, 153))]
def grad(t):
    for (t0, c0), (t1, c1) in zip(STOPS, STOPS[1:]):
        if t <= t1: return lerp(c0, c1, (t - t0) / (t1 - t0))
    return STOPS[-1][1]

def draw(size, maskable=False):
    S = size * 4  # supersample
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    bg = Image.new('RGBA', (S, S))
    px = bg.load()
    for y in range(S):
        for x in range(0, S):
            px[x, y] = grad((x + y) / (2 * S)) + (255,)
    mask = Image.new('L', (S, S), 0)
    md = ImageDraw.Draw(mask)
    if maskable: md.rectangle([0, 0, S, S], fill=255)
    else: md.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * .23), fill=255)
    im.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(im)
    k = S / 128 * (.78 if maskable else 1)   # maskable: keep face in safe zone
    o = (S - 128 * k) / 2
    P = lambda v: o + v * k
    d.line([P(64), P(14), P(64), P(28)], fill='white', width=int(5 * k))
    d.ellipse([P(55), P(12), P(73), P(28)], fill='white')
    d.rounded_rectangle([P(24), P(34), P(104), P(100)], radius=int(24 * k), fill='white')
    d.ellipse([P(41), P(56), P(57), P(72)], fill=(37, 99, 235))
    d.ellipse([P(71), P(56), P(87), P(72)], fill=(236, 72, 153))
    d.ellipse([P(49), P(59), P(54), P(64)], fill='white')
    d.ellipse([P(79), P(59), P(84), P(64)], fill='white')
    d.arc([P(52), P(72), P(76), P(90)], start=20, end=160, fill=(15, 27, 61), width=int(4.5 * k))
    d.ellipse([P(33), P(75), P(43), P(85)], fill=(249, 168, 212))
    d.ellipse([P(85), P(75), P(95), P(85)], fill=(249, 168, 212))
    return im.resize((size, size), Image.LANCZOS)

out = sys.argv[1]
for name, size, mk in [('icon-192.png', 192, False), ('icon-512.png', 512, False), ('icon-maskable-512.png', 512, True),
                       ('apple-touch-icon.png', 180, True), ('favicon-64.png', 64, False)]:
    draw(size, mk).save(f'{out}/{name}')
    print('wrote', name)
