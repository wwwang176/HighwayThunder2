"""
The number plate's picture (glb_plate.mjs) painted into each of a car's liveries' textures, in a rectangle no other
triangle of the body's paint reads: the plate's corners read its corners.

    python -I tools/models/livery_plate.py public/models/jdm.glb public/models/jdm --size 160 61 --find
    python -I tools/models/livery_plate.py public/models/jdm.glb public/models/jdm --size 160 61 --at X Y

--find lists rectangles of the texture no triangle (of any area in UV) reads, GROW px clear of the nearest one (their
top-left texels); --at paints the picture with its top-left texel at (X, Y) (refused if a triangle reads in it). The
plate's own triangles (the body's `extras.plate`) count as reading nothing.
"""
import argparse
import json
import os
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage

GROW = 3
WHITE = (242, 242, 240)
INK = (16, 16, 16)
FONT = 'C:/Windows/Fonts/NotoSansTC-VF.ttf'


def glb_paint(path):
    """The `body` mesh's paint primitive: UVs, triangles (its plate's left out)."""
    b = open(path, 'rb').read()
    jlen = struct.unpack_from('<I', b, 12)[0]
    j = json.loads(b[20:20 + jlen])
    bin0 = 20 + jlen + 8

    def acc(i, dtype, n):
        a = j['accessors'][i]
        v = j['bufferViews'][a['bufferView']]
        o = bin0 + v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.frombuffer(b, dtype=dtype, count=a['count'] * n, offset=o).reshape(-1, n) if n > 1 else np.frombuffer(b, dtype=dtype, count=a['count'], offset=o)

    body = next(n for n in j['nodes'] if n.get('name') == 'body')
    prim = next(p for p in j['meshes'][body['mesh']]['primitives'] if j['materials'][p['material']]['name'] == 'paint')
    ia = j['accessors'][prim['indices']]
    idx = acc(prim['indices'], {5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[ia['componentType']], 1)
    plate = prim.get('extras', {}).get('plate')
    if plate:
        idx = idx[:plate['indices']]
    return acc(prim['attributes']['TEXCOORD_0'], np.float32, 2), idx.reshape(-1, 3)


def used(uv, tri, w, h):
    """The texels some triangle with area in UV reads (grown by GROW)."""
    img = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(img)
    for t in tri:
        a, b, c = uv[t[0]], uv[t[1]], uv[t[2]]
        if abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) <= 1e-12:
            continue
        d.polygon([(float(p[0]) * w, float(p[1]) * h) for p in (a, b, c)], fill=255)
    return ndimage.binary_dilation(np.asarray(img) > 0, iterations=GROW)


def font(px):
    f = ImageFont.truetype(FONT, px)
    f.set_variation_by_axes([700])
    return f


def picture(w, h):
    """The plate: black frame, the game's name small along the top, `HT·2` large and slanted below (drawn 4x, shrunk)."""
    s = 4
    W, H = w * s, h * s
    img = Image.new('RGB', (W, H), WHITE)
    d = ImageDraw.Draw(img)
    k = H / 400
    frame = round(14 * k)
    d.rectangle([round(16 * k), round(16 * k), W - 1 - round(16 * k), H - 1 - round(16 * k)], outline=INK, width=frame)
    d.text((W / 2, 80 * k), 'HIGHWAY THUNDER', font=font(round(60 * k)), fill=INK, anchor='mm')
    big = Image.new('L', (W, H), 0)
    b = ImageDraw.Draw(big)
    f, px, mid = font(round(215 * k)), 215 * k, 248 * k
    gap, r = 0.32 * px, 0.055 * px  # the dot between HT and 2 (the font's own is a CJK one, full width)
    left = (W - (b.textlength('HT', font=f) + gap + b.textlength('2', font=f))) / 2
    b.text((left, mid), 'HT', font=f, fill=255, anchor='lm')
    dot = left + b.textlength('HT', font=f) + gap / 2
    b.ellipse([dot - r, mid - r, dot + r, mid + r], fill=255)
    b.text((left + b.textlength('HT', font=f) + gap, mid), '2', font=f, fill=255, anchor='lm')
    slant = 0.18
    big = big.transform(big.size, Image.AFFINE, (1, slant, -slant * 248 * k, 0, 1, 0), resample=Image.BICUBIC)
    img.paste(Image.new('RGB', (W, H), INK), (0, 0), big)
    return img.resize((w, h), Image.LANCZOS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('glb')
    ap.add_argument('dir')
    ap.add_argument('--size', nargs=2, type=int, required=True)
    ap.add_argument('--find', action='store_true')
    ap.add_argument('--at', nargs=2, type=int)
    ap.add_argument('--preview')
    a = ap.parse_args()
    pw, ph = a.size
    if a.preview:
        picture(pw, ph).save(a.preview)
        return
    lives = json.load(open(os.path.join(a.dir, 'liveries.json')))
    files = [os.path.join(a.dir, l['file']) for l in lives]
    w, h = Image.open(files[0]).size
    uv, tri = glb_paint(a.glb)
    busy = used(uv, tri, w, h)
    if a.find:
        free = ndimage.minimum_filter(~busy, size=(ph + 2 * GROW, pw + 2 * GROW), mode='constant', cval=False)
        ys, xs = np.nonzero(free)
        picks = []
        for cx, cy in zip(xs, ys):
            x, y = cx - (pw + 2 * GROW) // 2 + GROW, cy - (ph + 2 * GROW) // 2 + GROW
            if all(abs(x - px) > pw or abs(y - py) > ph for px, py in picks):
                picks.append((int(x), int(y)))
            if len(picks) == 5:
                break
        print('free rectangles (top-left texel):', picks)
        return
    x, y = a.at
    if busy[y:y + ph, x:x + pw].any():
        raise SystemExit(f'a triangle reads in the rectangle at {x}, {y}')
    pic = np.asarray(picture(pw, ph))
    for f in files:
        img = np.asarray(Image.open(f).convert('RGB')).copy()
        img[y:y + ph, x:x + pw] = pic
        Image.fromarray(img).save(f, quality=90)
    print(f'the plate at {x}, {y} ({pw} x {ph} px) in {len(files)} liveries; its UV: [{x} / {w}, {y} / {h}, {x + pw} / {w}, {y + ph} / {h}]')


if __name__ == '__main__':
    main()
