"""
A car's liveries' paint made even round its door handles: each paint job's texture (liveries.json) with the paint's
own flat colour where the door should be plain:

- the door skin round its handles (DOORS: z from..to each door, clear of its shut lines; y from..to; |x| from..to,
  not the mirrors): the part of every triangle inside it (clipped to it there, its UVs carried; grown by GROW px), all
  of it set to the paint - the generated handles' marks (a dark smudge under the front one); a texel some triangle
  with no part in there uses too left as it is. (Whole triangles reaching into the band took the black corner of a
  window frame with them; the handles' long thin triangles themselves read plain paint now: glb_handles.mjs.)
(Evening small specks over the whole paint too was tried: it took the black corner of a window frame in the white
paint, and the white paint's light grey shut lines, broken into short bits by the image's compression - not done.)

    python -I tools/models/livery_even.py public/models/jdm.glb public/models/jdm [--mask OUT.png]

Run after glb_crease.mjs (it reads the doors where that put them), before glb_handles.mjs.
"""
import argparse
import json
import os
import struct

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

GROW = 2
# (not past x1: the mirrors; up to y1 only - up to 0.32 it took the black belt moulding under the windows too)
DOORS = dict(z=[(-0.64, 0.17), (0.34, 1.04)], y0=0.13, y1=0.215, x=0.70, x1=0.85)


def clip(poly, k, lo, hi):
    """A polygon of (z, y, u, v) points clipped to lo <= p[k] <= hi (Sutherland-Hodgman, its UVs carried)."""
    for bound, keep in ((lo, lambda p: p[k] >= lo), (hi, lambda p: p[k] <= hi)):
        out = []
        for i, p in enumerate(poly):
            q = poly[i - 1]
            if keep(p):
                if not keep(q):
                    t = (bound - q[k]) / (p[k] - q[k])
                    out.append(tuple(q[c] + (p[c] - q[c]) * t for c in range(4)))
                out.append(p)
            elif keep(q):
                t = (bound - q[k]) / (p[k] - q[k])
                out.append(tuple(q[c] + (p[c] - q[c]) * t for c in range(4)))
        poly = out
        if not poly:
            break
    return poly


def door_footprint(pos, uv, tri, size):
    """Texels of the door skin round the handles: each outward triangle's part inside DOORS, in UV; and which
    triangles have a part in there."""
    im = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(im)
    touched = np.zeros(len(tri), bool)
    for i, t in enumerate(tri):
        if (np.abs(pos[t, 0]) < DOORS['x']).any() or (np.abs(pos[t, 0]) > DOORS['x1']).any():
            continue
        poly = [(pos[k, 2], pos[k, 1], uv[k, 0], uv[k, 1]) for k in t]
        for z0, z1 in DOORS['z']:
            p = clip(clip(poly, 0, z0, z1), 1, DOORS['y0'], DOORS['y1'])
            if len(p) >= 3:
                d.polygon([(q[2] * size, q[3] * size) for q in p], fill=255)
                touched[i] = True
    return np.asarray(im) > 0, touched


def glb_paint(path):
    """The `body` mesh's paint primitive: positions, UVs, triangles."""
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
    return acc(prim['attributes']['POSITION'], np.float32, 3), acc(prim['attributes']['TEXCOORD_0'], np.float32, 2), idx


def footprint(uv, tri, size):
    """Texels of these triangles."""
    im = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(im)
    for t in tri:
        d.polygon([(uv[k, 0] * size, uv[k, 1] * size) for k in t], fill=255)
    return np.asarray(im) > 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('glb')
    ap.add_argument('dir')
    ap.add_argument('--mask')
    a = ap.parse_args()
    pos, uv, tri = glb_paint(a.glb)
    liveries = json.load(open(os.path.join(a.dir, 'liveries.json')))
    size = Image.open(os.path.join(a.dir, liveries[0]['file'])).size[0]
    door, door_tris = door_footprint(pos, uv, tri, size)
    rest = footprint(uv, tri[~door_tris], size)
    door = ndimage.binary_dilation(door, iterations=GROW) & ~rest
    print(f'the door round the handles: {int(door_tris.sum())} triangles in part, {int(door.sum())} texels')
    for l in liveries:
        f = os.path.join(a.dir, l['file'])
        img = np.asarray(Image.open(f).convert('RGB')).copy()
        p = np.array([int(l['paint'][i:i + 2], 16) for i in (1, 3, 5)], np.uint8)
        changed = door & (np.abs(img.astype(np.int16) - p).max(-1) > 0)
        img[door] = p
        Image.fromarray(img).save(f, quality=90)
        print(f"{l['name']:7} {int(changed.sum())} texels round the handles set to {l['paint']}")
        if a.mask and l is liveries[0]:
            mk = img.copy()
            mk[changed] = (255, 60, 200)
            Image.fromarray(mk).save(a.mask)


if __name__ == '__main__':
    main()
