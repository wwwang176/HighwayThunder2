"""
Which of a car's triangles to snap to one flat colour, from its texture: in each of ZONES, every paint triangle whose
texels (its footprint in UV) are mostly the paint is listed 'paint', mostly the trim 'trim' - for glb_handles.mjs to
give each its own vertices reading one plain texel of that colour. The generated texture blurs paint into black
across the triangles' edges (the front bumper into its splitter, its canards' roots); snapped, every edge between
paint and black is a triangle's edge, sharp in every livery.

    python -I tools/models/glb_snap.py public/models/jdm.glb public/models/jdm/white.jpg tools/models/jdm-snap.json

Classed on one livery (white: its paint furthest from the trim): each texel by the nearer of PAINT and TRIM, a
triangle the trim when DARK of its texels are or more, else the paint; those in PAINT_BOXES the paint whatever. Not triangles of no area in UV, nor ones whose UVs are scrambled (their area in UV
over that on the car SCRAMBLED times the median or more: a few square cm spread over half the texture). Run after
glb_crease.mjs (it reads the triangles as that leaves them: their order's the generated model's), before
glb_handles.mjs.
"""
import argparse
import json
import struct

import numpy as np
from PIL import Image, ImageDraw

PAINT = (237, 237, 237)
TRIM = (20, 20, 20)
SCRAMBLED = 30
# (a triangle's the trim only when most of it is: the blurred ones, half paint, are the paint's - black only where it
# plainly is, the parts added on)
DARK = 0.75
# Each: a box every vertex of a triangle is in (|x| from..to, y from..to, z from..to).
ZONES = [
    dict(name='front bumper, lower', x=(0.0, 0.95), y=(-0.45, -0.05), z=(-2.3, -1.55)),
]
# Paint whatever its texture: the bumper's faces between the lower canards and the splitter (black in the texture,
# the canards' smeared down - the bumper's own, not a part added on).
PAINT_BOXES = [
    dict(name='under the lower canards', x=(0.66, 0.92), y=(-0.4125, -0.33), z=(-1.96, -1.7), up=0.5),
]  # (`up`: not faces whose normal's y is that or more - the splitter's top, black)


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
        return np.frombuffer(b, dtype=dtype, count=a['count'] * n, offset=o).reshape(-1, n)

    body = next(n for n in j['nodes'] if n.get('name') == 'body')
    prim = next(p for p in j['meshes'][body['mesh']]['primitives'] if j['materials'][p['material']]['name'] == 'paint')
    ia = j['accessors'][prim['indices']]
    idx = acc(prim['indices'], {5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[ia['componentType']], 1).reshape(-1, 3)
    return acc(prim['attributes']['POSITION'], np.float32, 3), acc(prim['attributes']['TEXCOORD_0'], np.float32, 2), idx


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('glb')
    ap.add_argument('texture')
    ap.add_argument('out')
    a = ap.parse_args()
    pos, uv, tri = glb_paint(a.glb)
    img = np.asarray(Image.open(a.texture).convert('RGB')).astype(np.int32)
    size = img.shape[0]
    dark = (np.abs(img - TRIM).sum(-1) < np.abs(img - PAINT).sum(-1))
    p = pos[tri]
    a3 = np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1) / 2
    q = uv[tri]
    a2 = np.abs((q[:, 1, 0] - q[:, 0, 0]) * (q[:, 2, 1] - q[:, 0, 1]) - (q[:, 1, 1] - q[:, 0, 1]) * (q[:, 2, 0] - q[:, 0, 0])) / 2
    ok = (a3 > 1e-9) & (a2 > 1e-12)
    ratio = np.where(ok, a2 / np.maximum(a3, 1e-12), 0)
    ok &= ratio < SCRAMBLED * np.median(ratio[ok])
    out = {'triangles': int(len(tri)), 'paint': [], 'trim': []}
    ax = np.abs(p[:, :, 0])

    def inside(z):
        return ((ax >= z['x'][0]) & (ax <= z['x'][1]) & (p[:, :, 1] >= z['y'][0]) & (p[:, :, 1] <= z['y'][1])
                & (p[:, :, 2] >= z['z'][0]) & (p[:, :, 2] <= z['z'][1])).all(1)

    fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    ny = fn[:, 1] / np.maximum(np.linalg.norm(fn, axis=1), 1e-12)
    forced = np.zeros(len(tri), bool)
    for z in PAINT_BOXES:
        f = inside(z) & ok & (ny < z['up'])
        out['paint'] += [int(t) for t in np.nonzero(f & ~forced)[0]]
        print(f"{z['name']}: {int(f.sum())} triangles paint")
        forced |= f
    for z in ZONES:
        inz = inside(z) & ok & ~forced
        n = {'paint': 0, 'trim': 0}
        for t in np.nonzero(inz)[0]:
            im = Image.new('L', (size, size), 0)
            ImageDraw.Draw(im).polygon([(uv[k, 0] * size, uv[k, 1] * size) for k in tri[t]], fill=255)
            m = np.asarray(im) > 0
            if not m.any():
                continue
            c = 'trim' if dark[m].mean() >= DARK else 'paint'
            out[c].append(int(t))
            n[c] += 1
        print(f"{z['name']}: {n['paint']} triangles paint, {n['trim']} trim")
    json.dump(out, open(a.out, 'w'))


if __name__ == '__main__':
    main()
