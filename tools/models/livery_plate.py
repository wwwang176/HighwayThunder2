"""
A white square for a car's number plate (glb_plate.mjs) painted into each of its liveries' textures, where no
triangle of the body's paint reads: the plate's vertices all read its middle texel, white in every paint job.

    python -I tools/models/livery_plate.py public/models/jdm.glb public/models/jdm --find
    python -I tools/models/livery_plate.py public/models/jdm.glb public/models/jdm --at X Y

--find lists squares of the texture no triangle (of any area in UV) reads, SIZE px round and GROW px clear of the
nearest one; --at paints the square centred on texel (X, Y) (refused if a triangle reads in it). Run before
glb_plate.mjs (its plate's texel read nowhere yet) or after it (its triangles read one texel each: no area).
"""
import argparse
import json
import os
import struct

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

SIZE = 20
GROW = 3
WHITE = (242, 242, 240)


def glb_paint(path):
    """The `body` mesh's paint primitive: UVs, triangles."""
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
    idx = acc(prim['indices'], {5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[ia['componentType']], 1).reshape(-1, 3)
    return acc(prim['attributes']['TEXCOORD_0'], np.float32, 2), idx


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('glb')
    ap.add_argument('dir')
    ap.add_argument('--find', action='store_true')
    ap.add_argument('--at', nargs=2, type=int)
    a = ap.parse_args()
    lives = json.load(open(os.path.join(a.dir, 'liveries.json')))
    files = [os.path.join(a.dir, l['file']) for l in lives]
    w, h = Image.open(files[0]).size
    uv, tri = glb_paint(a.glb)
    busy = used(uv, tri, w, h)
    half = SIZE // 2
    if a.find:
        free = ndimage.minimum_filter(~busy, size=SIZE + 2 * GROW, mode='constant', cval=False)
        ys, xs = np.nonzero(free)
        picks = []
        for x, y in zip(xs, ys):
            if all(abs(x - px) > 64 or abs(y - py) > 64 for px, py in picks):
                picks.append((int(x), int(y)))
            if len(picks) == 5:
                break
        print('free squares (centre texel):', picks)
        return
    x, y = a.at
    if busy[y - half:y + half, x - half:x + half].any():
        raise SystemExit(f'a triangle reads in the square at {x}, {y}')
    for f in files:
        img = np.asarray(Image.open(f).convert('RGB')).copy()
        img[y - half:y + half, x - half:x + half] = WHITE
        Image.fromarray(img).save(f, quality=90)
    print(f'white square at {x}, {y} ({SIZE} px) in {len(files)} liveries; its UV: [{x + 0.5} / {w}, {y + 0.5} / {h}]')


if __name__ == '__main__':
    main()
