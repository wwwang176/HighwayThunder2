"""
A car's liveries' paint made even where the generated texture went wrong, all in the texture: each paint job's
texture (liveries.json) with one flat colour - the paint's own, or the trim's (#141414) - in each of REGIONS:

- the door skin round its handles (z from..to each door, clear of its shut lines; y from..to; |x| from..to, not the
  mirrors): the generated handles' marks (a dark smudge under the front one);
- the shut line between the doors: dashes of a one-texel line, lighter and darker by turns - plain paint here; a
  line of one even colour laid over it instead (glb_handles.mjs), reading LINE_UV, where LINE (paint mixed LINE_MIX
  toward the trim) is painted in a square of texture no triangle uses;
- the front bumper's corners by the canards, and its faces between the lower canards and the splitter: the paint,
  not the canards' black smeared over them nor the splitter's stepped into them;

the parts black whole (trim_parts: the canards, the doors' bottom edge, the rear underside, the A pillars' outside) the
trim's; the roof's black untinted (ROOF); and the front
bumper's lower half's blur between paint and black sharpened (SHARP_ZONE).

Each region is a box seen along one axis (the side: x, as |x|, both sides; front or rear: z), its triangles (wholly
in its depth, facing as it says) clipped to it there with their UVs carried; their texels there (grown by GROW px)
set, but a texel some triangle with no part in any region uses too left as it is (not counting triangles whose UVs
are scrambled: see `scrambled`). (Whole triangles reaching into the
door band took the black corner of a window frame with them; the handles' long thin triangles read plain paint:
glb_handles.mjs.) (Evening small specks over the whole paint too was tried: it took the black corner of a window
frame in the white paint, and the white paint's light grey shut lines - not done.)

    python -I tools/models/livery_even.py public/models/jdm.glb public/models/jdm [--mask OUT.png]

Run last, after glb_crease.mjs and glb_handles.mjs: it reads the triangles' UVs as they are in the end (the ones
glb_handles.mjs gave their own one-texel UVs - the doors' handles' strip, plain paint; the shut line - read no texel
here any more, so their old texels are free to even; triangles of no area in UV are left out).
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
# Parts black in the texture, whole (each triangle picked; its texels, grown by `grow` px, the trim's - over whatever
# else reads them, their edges the parts' own):
# - the front bumper's canards, upper and lower, both sides - their plates only, the bumper round them its paint:
#   each triangle wholly in CANARD with a vertex at their tips (|x| `tip` or more) that is a plate's face (normal's
#   |y| `plate` or more), a plate's edge (every vertex at the tips - but the bumper's side wall between their rear
#   ends: running up more than `wall`, under `along` along) or a sliver (under `sliver` m2); not the bumper's faces
#   slanting out to their tips;
# - the doors' bottom edge, where they turn in to the sills: long thin triangles from the front door's front to the
#   rear door's rear, their UVs a 3 px column - a lumpy dark line with a black dot under it, made one black;
# - the rear bumper's underside between and beside the diffuser fins: each wholly in UNDER facing down (normal's y
#   under `down`) or wholly below `low` (the narrow steps there) - blue blurred into black between the fins.
# - the A pillars' faces outside the car, black like the roof and the other pillars: the generated texture had them
#   paint up their lower half, blurred into black above. Each triangle's middle in a box (|x|, y, z from..to: the
#   pillar; its knuckle up at the roof; its root by the mirror, down to the hood - not the door frame behind it),
#   facing out - not the inside of them.
CANARD = dict(x0=0.69, x1=0.9, tip=0.86, y0=-0.37, y1=-0.09, z0=-1.93, z1=-1.57, wall=0.06, along=0.05,
              plate=0.6, sliver=3e-4, grow=0)
SILL = dict(x0=0.765, x1=0.8, y0=-0.337, y1=-0.316, z0=-0.72, z1=0.66, grow=1)
UNDER = dict(x0=0.0, x1=0.62, y0=-0.36, y1=-0.145, z0=1.95, z1=3.0, down=-0.3, low=-0.1615, grow=1)
A_PILLAR = dict(boxes=[((0.53, 0.72), (0.39, 0.66), (-0.75, -0.16)), ((0.53, 0.58), (0.655, 0.70), (-0.20, -0.12)),
                       ((0.69, 0.735), (0.31, 0.36), (-0.70, -0.58))], grow=1)
# The front bumper's lower half (a box every vertex of a triangle is in): its texture blurs the paint into black
# across 3-5 texels (into the splitter, the intakes); each texel between the two (within OFF_LINE of the line from
# the paint to the trim) pushed SHARPEN times further from the middle - the blur about a third as wide, still soft.
SHARP_ZONE = dict(x0=0.0, x1=0.95, y0=-0.45, y1=-0.05, z0=-2.3, z1=-1.55)
SHARPEN = 3.0
OFF_LINE = 40
# The headlights' grey housings (front faces, normal's z under `front`, wholly in the box): their texture blotched (a
# dark mark under the middle lamp, mottling low left), their edge to the paint a dark blurred ring. Each texel classed
# on the blue livery (paint: blue over red by SAT or more, not darker than LUM; housing: grey - unsaturated, LUM or
# lighter; the rest, dark or between, the nearer of the two), then in every livery the paint or its housing grey (the
# median of its housing texels), blended over SOFT px at their edge - in texels the bumper round them (within NEAR)
# reads too, one texel round, but not ones read further off.
HOUSING = dict(x0=0.33, x1=0.82, y0=-0.085, y1=0.065, z0=-2.3, z1=-1.8, front=-0.2, reach=4)
SAT, LUM, SOFT = 60, 110, 0
# (the housing set in: a frame FRAME_W px round its grey, one dark - the generated one was a blurred, broken ring)
FRAME, FRAME_W = (40, 40, 42), 1
# (dark texels in a patch of DARK_AREA px or more stay as they are: the intakes, not a blotch or a ring)
DARK, DARK_AREA = 70, 150
# The roof, its pillars, rails and the window frames (each triangle's middle above `y`, the belt line): their black
# drawn with a little of each livery's paint in it - reddish on the red car, bluish on the blue, along the rails over
# the side windows. Each texel of theirs (grown `grow` px over texels no other triangle reads: the ones sampled at
# their edges) dark in the white livery (its mean under `lum`: its black there is grey, no tint) that livery's in
# every one - the same black, its shading kept; their paint and the brake light left (not dark, or the same in every
# livery anyway).
ROOF = dict(y=0.30, lum=60, grow=2)
# Each: `axis` seen along ('x': the sides, |x|; 'z': front or rear), `a` its spans of the other across (|x| when axis
# z, z when axis x), `y` from..to, `depth` from..to along the axis (every vertex), `facing` (optional: on the face's
# normal, x made outward), `whole` (optional: only triangles wholly in `y` - one reaching in from below clipped is a
# thin strip of its UVs, grown over the rest of them), `colour` 'paint' or 'trim'.
# (the door: not past |x| 0.85: the mirrors; up to y 0.215 only - up to 0.32 it took the black belt moulding too)
REGIONS = [
    dict(name='door round the handles', axis='x', a=[(-0.64, 0.17), (0.34, 1.04)], y=(0.13, 0.215), depth=(0.70, 0.85), colour='paint'),
    dict(name='shut line', axis='x', a=[(0.205, 0.26)], y=(-0.305, 0.255), depth=(0.70, 0.86), colour='paint'),
    dict(name='front bumper corners', axis='z', a=[(0.72, 0.92)], y=(-0.385, -0.09), depth=(-3.0, -1.55),
         facing=lambda n: n[0] > 0.5 and n[1] < 0.5, whole=True, colour='paint'),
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


def in_box(p, b):
    """Which triangles (vertices p: n x 3 x 3) are wholly in box b (|x|, y, z)."""
    ax = np.abs(p[:, :, 0])
    return ((ax >= b['x0']) & (ax <= b['x1']) & (p[:, :, 1] >= b['y0']) & (p[:, :, 1] <= b['y1'])
            & (p[:, :, 2] >= b['z0']) & (p[:, :, 2] <= b['z1'])).all(1)


def trim_parts(pos, tri):
    """The canards, the doors' bottom edge, the rear underside: which triangles, each."""
    p = pos[tri]
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    ny = n[:, 1] / np.maximum(np.linalg.norm(n, axis=1), 1e-12)
    tips = (np.abs(p[:, :, 0]) >= CANARD['tip']).sum(1)
    span = lambda c: p[:, :, c].max(1) - p[:, :, c].min(1)
    wall = (tips == 3) & (span(2) < CANARD['along']) & (span(1) > CANARD['wall'])
    area = np.linalg.norm(n, axis=1) / 2
    plate = (np.abs(ny) >= CANARD['plate']) | ((tips == 3) & ~wall) | (area < CANARD['sliver'])
    canard = in_box(p, CANARD) & (tips > 0) & plate
    under = in_box(p, UNDER) & ((ny < UNDER['down']) | (p[:, :, 1] <= UNDER['low']).all(1))
    c = p.mean(1)
    out = n[:, 0] * np.sign(c[:, 0]) > 0
    ac = np.abs(c[:, 0])
    pillar = np.zeros(len(tri), bool)
    for (x0, x1), (y0, y1), (z0, z1) in A_PILLAR['boxes']:
        pillar |= (ac > x0) & (ac < x1) & (c[:, 1] > y0) & (c[:, 1] < y1) & (c[:, 2] > z0) & (c[:, 2] < z1)
    return [('canards', canard, CANARD['grow']), ('doors\' bottom edge', in_box(p, SILL), SILL['grow']),
            ('rear underside', under, UNDER['grow']), ('A pillars', pillar & out, A_PILLAR['grow'])]


def sharpen(img, mask, paint, trim):
    """Texels of `mask` between the paint and the trim pushed SHARPEN times further from the middle of the two."""
    d = trim - paint
    l2 = float(d @ d)
    if l2 < 40 ** 2:
        return 0
    c = img[mask].astype(np.float32)
    t = ((c - paint) @ d) / l2
    off = np.linalg.norm(c - paint - t[:, None] * d, axis=1)
    sel = (t > 0) & (t < 1) & (off <= OFF_LINE)
    t2 = np.clip((t - 0.5) * SHARPEN + 0.5, 0, 1)
    c[sel] = paint + t2[sel, None] * d
    img[mask] = c.round().clip(0, 255).astype(np.uint8)
    return int(sel.sum())


COVER = 4
NEAR = 0.05
# (a texel the part shares with a triangle beside it: black by EDGE_BIAS times how much the part covers, up to whole -
# the parts' thin edge faces read slivers of such texels, lighter dashes along them at 1)
EDGE_BIAS = 4.0


def coverage(uv, tri, size):
    """How much of each texel these triangles cover, 0..1 (drawn COVER times finer, averaged): a part's edge across a
    texel blends into what's beside it, not a step."""
    big = footprint(uv, tri, size * COVER).astype(np.float32)
    return big.reshape(size, COVER, size, COVER).mean((1, 3))


def housing_classes(blue):
    """On the blue livery's texture: which texels are the housing's grey (else the paint) - the dark and the between
    the nearer of the two."""
    c = blue.astype(np.int32)
    lum = c.mean(-1)
    paint = (c[..., 2] - c[..., 0] >= SAT) & (lum >= LUM * 0.6)
    grey = (np.abs(c[..., 2] - c[..., 0]) < SAT / 2) & (lum >= LUM)
    d_paint = ndimage.distance_transform_edt(~paint)
    d_grey = ndimage.distance_transform_edt(~grey)
    return grey | (~paint & (d_grey < d_paint))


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
    # the parts black whole: each texel by how much of it they cover (a part's edge soft, not stepped), over what
    # triangles round them read too - not ones further off (by NEAR or more: some other part's texels beside theirs)
    p = pos[tri]
    alpha = np.zeros((size, size), np.float32)
    for name, sel, grow in trim_parts(pos, tri):
        cov = coverage(uv, tri[sel & ~mixed], size)
        if grow:
            cov = np.maximum(cov, ndimage.binary_dilation(cov > 0.5, iterations=grow).astype(np.float32))
        lo, hi = p[sel].reshape(-1, 3).min(0) - NEAR, p[sel].reshape(-1, 3).max(0) + NEAR
        lo[0], hi[0] = min(lo[0], -hi[0]), max(hi[0], -lo[0])  # (both sides)
        near = ((p >= lo) & (p <= hi)).all(2).any(1)
        # (a texel only the part reads: black whole, however little of it a thin island covers; one a triangle
        # beside it reads too: by how much the part covers - their edge)
        beside = footprint(uv, tri[near & ~sel & ~mixed], size)
        cov = np.where(beside, np.clip(cov * EDGE_BIAS, 0, 1), (cov > 0).astype(np.float32))
        far_used = footprint(uv, tri[~near & ~mixed], size)
        # (and the texel round them no triangle reads - a thin edge's one-texel island reads its neighbours too)
        cov[ndimage.binary_dilation(cov > 0) & ~beside & ~far_used & ~footprint(uv, tri[sel & ~mixed], size)] = 1
        cov[far_used] = 0
        alpha = np.maximum(alpha, cov)
        print(f'{name}: {int(sel.sum())} triangles black')
    black = alpha > 0
    # the bumper's lower half to sharpen: its triangles' texels, but those any other triangle reads, and the ones set
    zone = in_box(p, SHARP_ZONE) & ~mixed
    sharp = footprint(uv, tri[zone], size) & ~footprint(uv, tri[~zone & ~mixed], size) & ~black
    for foot in feet:
        sharp &= ~foot
    print(f'the front bumper\'s lower half: {int(zone.sum())} triangles, {int(sharp.sum())} texels to sharpen')
    # the headlights' housings: their texels, but those any other triangle reads
    fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    nz = fn[:, 2] / np.maximum(np.linalg.norm(fn, axis=1), 1e-12)
    hz = in_box(p, HOUSING) & (nz < HOUSING['front']) & ~mixed
    # (texels the bumper round them reads too included - their edge is the class map's; not ones read further off)
    lo, hi = p[hz].reshape(-1, 3).min(0) - NEAR, p[hz].reshape(-1, 3).max(0) + NEAR
    lo[0], hi[0] = min(lo[0], -hi[0]), max(hi[0], -lo[0])
    hnear = ((p >= lo) & (p <= hi)).all(2).any(1)
    hmask = (ndimage.binary_dilation(footprint(uv, tri[hz], size), iterations=HOUSING['reach'])
             & footprint(uv, tri[hnear & ~mixed], size) & ~footprint(uv, tri[~hnear & ~mixed], size) & ~black)
    blue = next(l for l in liveries if l['name'] == 'blue')
    blue_img = np.asarray(Image.open(os.path.join(a.dir, blue['file'])).convert('RGB'))
    is_grey = housing_classes(blue_img)
    # (the grey whole - its blotches filled, its specks gone - and a ring of FRAME_W px round it the frame's dark)
    is_grey = ndimage.binary_opening(ndimage.binary_closing(is_grey, iterations=2), iterations=1)
    frame = ndimage.binary_dilation(is_grey, iterations=FRAME_W) & ~is_grey
    dark = blue_img.astype(np.int32).mean(-1) < DARK
    lab, n = ndimage.label(dark)
    big = np.concatenate([[False], ndimage.sum(dark, lab, range(1, n + 1)) >= DARK_AREA])
    hmask &= ~big[lab]
    grey_a = ndimage.gaussian_filter(is_grey.astype(np.float32), SOFT) if SOFT else is_grey.astype(np.float32)
    print(f'the headlights\' housings: {int(hz.sum())} triangles, {int(hmask.sum())} texels, {int((hmask & is_grey).sum())} grey')
    # the roof's black: its texels (but those any triangle below reads too) dark in the white livery
    on_roof = (p.mean(1)[:, 1] > ROOF['y']) & ~mixed
    white = np.asarray(Image.open(os.path.join(a.dir, next(l for l in liveries if l['name'] == 'white')['file'])).convert('RGB'))
    below = footprint(uv, tri[~on_roof & ~mixed], size)
    roof = (ndimage.binary_dilation(footprint(uv, tri[on_roof], size), iterations=ROOF['grow']) & ~below
            & (white.astype(np.int32).mean(-1) < ROOF['lum']))
    print(f'the roof: {int(on_roof.sum())} triangles, {int(roof.sum())} texels its black untinted')
    h = LINE_HALF
    cu, cv = LINE_AT
    if rest[cv - h - 4:cv + h + 4, cu - h - 4:cu + h + 4].any():
        raise SystemExit('the line colour square is on texture a triangle uses')
    for l in liveries:
        f = os.path.join(a.dir, l['file'])
        img = np.asarray(Image.open(f).convert('RGB')).copy()
        was = img.copy()
        img[roof] = white[roof]
        paint, trim = hex_rgb(l['paint']), hex_rgb(TRIM)
        for r, foot in zip(REGIONS, feet):
            img[foot] = (paint if r['colour'] == 'paint' else trim).round().astype(np.uint8)
        n_sharp = sharpen(img, sharp, paint, trim)
        hg = np.median(img[hmask & is_grey & ndimage.binary_erosion(is_grey, iterations=2)], axis=0)
        ga = grey_a[hmask][:, None]
        img[hmask] = (paint * (1 - ga) + hg * ga).round().clip(0, 255).astype(np.uint8)
        img[hmask & frame] = FRAME
        a3 = alpha[..., None]
        img[:] = (img * (1 - a3) + trim * a3).round().clip(0, 255).astype(np.uint8)
        img[cv - h:cv + h, cu - h:cu + h] = (paint * (1 - LINE_MIX) + trim * LINE_MIX).round().astype(np.uint8)
        changed = np.abs(img.astype(np.int16) - was).max(-1) > 0
        Image.fromarray(img).save(f, quality=90)
        print(f"{l['name']:7} {int(changed.sum())} texels set ({n_sharp} sharpened)")
        if a.mask and l is liveries[0]:
            mk = img.copy()
            mk[changed] = (255, 60, 200)
            Image.fromarray(mk).save(a.mask)


if __name__ == '__main__':
    main()
