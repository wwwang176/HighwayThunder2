"""
A car's liveries' paint made even where the generated texture went wrong: each paint job's texture (liveries.json)
with one flat colour - the paint's own, or the trim's (#141414) - in each of REGIONS:

- the door skin round its handles (z from..to each door, clear of its shut lines; y from..to; |x| from..to, not the
  mirrors): the generated handles' marks (a dark smudge under the front one);
- the shut line between the doors: dashes of a one-texel line, lighter and darker by turns - plain paint here; a
  line of one even colour laid over it instead (glb_handles.mjs), reading LINE_UV, where LINE (paint mixed LINE_MIX
  toward the trim) is painted in a square of texture no triangle uses; the trim's colour too, beside it (TRIM_AT),
  read by the doors' bottom edge's long thin triangles, the canards and the rear underside (glb_handles.mjs);
- the front bumper's corners by the canards, and its faces between the lower canards and the splitter: the paint,
  not the canards' black smeared over them nor the splitter's stepped into them (the canards
  themselves, and the rear bumper's underside, read the trim square: glb_handles.mjs).

Each region is a box seen along one axis (the side: x, as |x|, both sides; front or rear: z), its triangles (wholly
in its depth, facing as it says) clipped to it there with their UVs carried; their texels there (grown by GROW px)
set, but a texel some triangle with no part in any region uses too left as it is (not counting triangles whose UVs
are scrambled: see `scrambled`). (Whole triangles reaching into the
door band took the black corner of a window frame with them; the handles' long thin triangles read plain paint:
glb_handles.mjs.) (Evening small specks over the whole paint too was tried: it took the black corner of a window
frame in the white paint, and the white paint's light grey shut lines - not done.)

    python -I tools/models/livery_even.py public/models/jdm.glb public/models/jdm [--mask OUT.png]

Run last, after glb_crease.mjs and glb_handles.mjs: it reads the triangles' UVs as they are in the end (the ones
glb_handles.mjs gave their own one-texel UVs - plain paint, the line, the trim - read no texel here any more, so
their old texels are free to even; triangles of no area in UV are left out).
"""
import argparse
import json
import os
import struct

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

GROW = 2
TRIM = '#141414'
# The shut line's colour, and the free square of texture it's painted in (centre, half side; px of 1024).
LINE_MIX = 0.28
LINE_AT, LINE_HALF = (184, 824), 8  # (on the image's 8 px blocks: its compression keeps it one colour)
TRIM_AT = (216, 824)
# Each: `axis` seen along ('x': the sides, |x|; 'z': front or rear), `a` its spans of the other across (|x| when axis
# z, z when axis x), `y` from..to, `depth` from..to along the axis (every vertex), `facing` (optional: on the face's
# normal, x made outward), `whole` (optional: only triangles wholly in `y` - one reaching in from below clipped is a
# thin strip of its UVs, grown over the rest of them), `colour` 'paint' or 'trim'.
# (the door: not past |x| 0.85: the mirrors; up to y 0.215 only - up to 0.32 it took the black belt moulding too)
REGIONS = [
    dict(name='door round the handles', axis='x', a=[(-0.64, 0.17), (0.34, 1.04)], y=(0.13, 0.215), depth=(0.70, 0.85), colour='paint'),
    dict(name='shut line', axis='x', a=[(0.205, 0.26)], y=(-0.305, 0.255), depth=(0.70, 0.86), colour='paint'),
    dict(name='front bumper corners', axis='z', a=[(0.72, 0.92)], y=(-0.385, -0.09), depth=(-3.0, -1.55),
         facing=lambda n: n[0] > 0.5 and n[1] < 0.5, colour='paint'),
    # (between the lower canards and the splitter: their black blurred in from the side, and the splitter's stepped
    # into the paint; not the splitter's top, facing up)
    dict(name='under the lower canards', axis='z', a=[(0.66, 0.92)], y=(-0.4125, -0.33), depth=(-1.96, -1.7),
         facing=lambda n: n[1] < 0.5, whole=True, colour='paint'),
]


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


def region_footprint(r, pos, uv, tri, size):
    """Texels of a region: each of its triangles' part inside it, in UV; and which triangles have a part in there."""
    im = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(im)
    touched = np.zeros(len(tri), bool)
    ax = 0 if r['axis'] == 'x' else 2
    for i, t in enumerate(tri):
        if not uv_area(uv, t):
            continue
        p = pos[t]
        depth = np.abs(p[:, 0]) if ax == 0 else p[:, 2]
        if (depth < r['depth'][0]).any() or (depth > r['depth'][1]).any():
            continue
        if r.get('whole') and ((p[:, 1] < r['y'][0]).any() or (p[:, 1] > r['y'][1]).any()):
            continue
        if 'facing' in r:
            n = np.cross(p[1] - p[0], p[2] - p[0])
            l = np.linalg.norm(n)
            if not l:
                continue
            n = n / l
            n[0] *= np.sign(p[:, 0].mean()) or 1
            if not r['facing'](n):
                continue
        across = p[:, 2] if ax == 0 else np.abs(p[:, 0])
        poly = [(across[c], p[c, 1], uv[k, 0], uv[k, 1]) for c, k in enumerate(t)]
        for a0, a1 in r['a']:
            q = clip(clip(poly, 0, a0, a1), 1, *r['y'])
            if len(q) >= 3:
                d.polygon([(e[2] * size, e[3] * size) for e in q], fill=255)
                touched[i] = True
    return np.asarray(im) > 0, touched


def hex_rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32)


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


def uv_area(uv, t):
    """Whether a triangle covers any area in UV (not one texel read whole: glb_handles.mjs's)."""
    a, b, c = uv[t[0]], uv[t[1]], uv[t[2]]
    return abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 1e-12


SCRAMBLED = 30


def scrambled(pos, uv, tri):
    """Which triangles' UVs are scrambled: their area in UV over their area on the car SCRAMBLED times the body's
    median or more (by the mirrors' bases, a few square cm spread over half the texture: they read its blur, whatever
    a few texels in it are)."""
    p = pos[tri]
    a3 = np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1) / 2
    q = uv[tri]
    a2 = np.abs((q[:, 1, 0] - q[:, 0, 0]) * (q[:, 2, 1] - q[:, 0, 1]) - (q[:, 1, 1] - q[:, 0, 1]) * (q[:, 2, 0] - q[:, 0, 0])) / 2
    ok = (a3 > 1e-9) & (a2 > 1e-12)
    ratio = np.where(ok, a2 / np.maximum(a3, 1e-12), 0)
    return ok & (ratio >= SCRAMBLED * np.median(ratio[ok]))


def footprint(uv, tri, size):
    """Texels of these triangles (those with an area in UV)."""
    im = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(im)
    for t in tri:
        if not uv_area(uv, t):
            continue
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
    feet, touched = [], np.zeros(len(tri), bool)
    for r in REGIONS:
        foot, t = region_footprint(r, pos, uv, tri, size)
        feet.append(foot)
        touched |= t
        print(f"{r['name']}: {int(t.sum())} triangles in part")
    mixed = scrambled(pos, uv, tri)
    print(f'{int(mixed.sum())} triangles with scrambled UVs left out of the texels kept')
    rest = footprint(uv, tri[~touched & ~mixed], size)
    feet = [ndimage.binary_dilation(f, iterations=GROW) & ~rest for f in feet]
    h = LINE_HALF
    for cu, cv in (LINE_AT, TRIM_AT):
        if rest[cv - h - 4:cv + h + 4, cu - h - 4:cu + h + 4].any():
            raise SystemExit('a colour square is on texture a triangle uses')
    for l in liveries:
        f = os.path.join(a.dir, l['file'])
        img = np.asarray(Image.open(f).convert('RGB')).copy()
        was = img.copy()
        paint, trim = hex_rgb(l['paint']), hex_rgb(TRIM)
        for r, foot in zip(REGIONS, feet):
            img[foot] = (paint if r['colour'] == 'paint' else trim).round().astype(np.uint8)
        (cu, cv), (tu, tv) = LINE_AT, TRIM_AT
        img[cv - h:cv + h, cu - h:cu + h] = (paint * (1 - LINE_MIX) + trim * LINE_MIX).round().astype(np.uint8)
        img[tv - h:tv + h, tu - h:tu + h] = trim.round().astype(np.uint8)
        changed = np.abs(img.astype(np.int16) - was).max(-1) > 0
        Image.fromarray(img).save(f, quality=90)
        print(f"{l['name']:7} {int(changed.sum())} texels set")
        if a.mask and l is liveries[0]:
            mk = img.copy()
            mk[changed] = (255, 60, 200)
            Image.fromarray(mk).save(a.mask)


if __name__ == '__main__':
    main()
