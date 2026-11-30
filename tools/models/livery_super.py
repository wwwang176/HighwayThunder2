"""
The supercar's liveries' paint made even where the generated texture blurred it, in the texture: each paint job's
texture (liveries.json), its triangles in ZONES each made one flat colour.

Each triangle of the paint mesh in a zone (every vertex in the box; |x| both sides) is classed on two liveries' textures
(REF, two paints): a texel is the paint's if the two differ there (by PAINT_DIFF - each repainted in its own paint),
dark trim if they agree and it is dark and neutral (LUM, SAT). A triangle mostly paint is flat paint in every livery; one
mostly dark trim (or any in a zone marked `dark`) the darker end (TRIM_PCT) of its own dark texels; else (the lamps,
their housings' grey) left. Its texels: those whose centres it covers, and the free ones within GROW px (no triangle's -
a thin face reads them); not one a triangle far off on the car reads too (TEXEL_FAR: UV overlaps).

- rear lower corners: the panel behind the rear wheels (a grey-white smear) and the struts over the diffuser (paint
  blurred into the black);
- the tail lamp bar's middle: a paint-coloured block between the two red halves - made the housing's dark;
- the sills ahead of the rear wheels: a few bright specks;
- the headlights: the black of their housings blurred into the paint;

and the side intakes' pockets shaded from the paint at their opening to dark inside (POCKETS).

    python -I tools/models/livery_super.py public/models/supercar.glb public/models/supercar
"""
import argparse
import importlib.util
import json
import os

import numpy as np
from PIL import Image

_here = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('livery_muscle', os.path.join(_here, 'livery_muscle.py'))
lm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(lm)
le = lm.le

REF = ('yellow', 'blue')
PAINT_DIFF, LUM, SAT = 40, 80, 45
TRIM_PCT = 20
GROW = 1.5
TEXEL_FAR = 0.04
TEX_SIZE = 1024
MAX_UV_PX = 20000
# The square the broken-UV triangles read (glb_uv_reseat.py): centre (u, v), half side - on the image's 8 px blocks,
# no triangle there; painted the dark of the sills' trim (SILL_TRIM: its triangles' dark texels' median).
SQUARE = ((608, 1000), 8)
# ... and those whose neighbours are paint read this one, painted each livery's paint
PAINT_SQUARE = ((104, 152), 8)
# (also broken: stretched RATIO_MAX times the body's median texels per m2 or more, wholly below y LOW_Y - the sills'
# and arches' faces; not the deck's, up top)
RATIO_MAX, LOW_Y = 20, 0.1
SILL_TRIM = dict(x=(0.6, 0.9), y=(-0.27, -0.1), z=((0.9, 1.6), (-1.6, -0.9)))
# (sharpening: the paint..dark fraction smoothed over SHARP_SOFT px first - the image's compression noise otherwise
# pushed to either end: specks)
SHARP_SOFT, SHARP_K = 1.0, 2.5
# Each: |x| from..to, y from..to, z from..to; `dark`: every triangle there the trim's dark; `paint`: the paint.
ZONES = [
    # (the side intakes' upper lip: a strip of the skin over the opening, facing sideways, a few texels wide - it read
    # the dark beside it, a dark band along the opening's top)
    dict(name='side intakes\' upper lip', x=(0.88, 0.89), y=(0.07, 0.14), z=(0.3, 0.72), paint=True),
    # (their rear top corner: the rear edge's strip, drawn darker at its top end, and the speck of a face at the corner
    # - a dark tip past the opening)
    dict(name='side intakes\' rear top corner', x=(0.884, 0.913), y=(-0.07, 0.137), z=(0.51, 0.711), paint=True),
    dict(name='rear lower corners', x=(0.38, 0.93), y=(-0.3, 0.1), z=(1.7, 2.2)),
    # (the strip behind the tail lamps' plates, seen through the gap between their halves: paint there, made dark)
    dict(name='behind the tail lamp bar', x=(0.0, 0.32), y=(0.14, 0.175), z=(2.13, 2.16), dark=True),
    dict(name='sills ahead of the rear wheels', x=(0.58, 0.72), y=(-0.27, -0.16), z=(1.2, 1.55)),
]
HOUSING = (22, 22, 24)  # (a `dark` triangle with no dark texels of its own: the lamps' housing)
# Sharpened, texel by texel (the lamps are drawn in these triangles - not one colour each): the blur between the paint
# and the housing's dark pushed SHARPEN times from its middle (livery_even.sharpen); the lamps' bright left.
SHARP = [
    dict(name='headlights', x=(0.3, 0.9), y=(-0.2, 0.08), z=(-2.2, -1.6)),
]
# The side intakes behind the doors, both sides: their pockets (every vertex in the box, one deeper than `rim`) shaded
# by depth - each texel the paint at the opening (|x| `rim`), the pocket's own dark `ramp` m in, blended between
# (the dark: the darker end, TRIM_PCT, of the pocket's dark texels in that livery). Was paint and dark mottled on the
# rear wall, a brown-grey band along the top lip, paint bleeding in at the edges.
POCKETS = [
    dict(name='side intakes', x=(0.6, 0.93), y=(-0.21, 0.15), z=(0.28, 0.84), rim=0.87, ramp=0.08, ceiling=-0.3, skin_nx=0.9, wall_nz=0.8),
]


def sharpen_soft(img, was, mask, paint, dark):
    """The texels of `mask` between the paint and the dark (within OFF_LINE of the line between them): their fraction
    along it, smoothed over SHARP_SOFT px among them, pushed SHARP_K times from the middle; the rest (the lamps) left."""
    d = dark - paint
    l2 = float(d @ d)
    if l2 < 40 ** 2:
        return
    c = was.astype(np.float32)
    t = ((c - paint) @ d) / l2
    off = np.linalg.norm(c - paint - t[..., None] * d, axis=-1)
    on = mask & (off <= le.OFF_LINE) & (t > -0.2) & (t < 1.2)
    w = on.astype(np.float32)
    from scipy import ndimage
    ts = ndimage.gaussian_filter(np.where(on, t, 0), SHARP_SOFT) / np.maximum(ndimage.gaussian_filter(w, SHARP_SOFT), 1e-6)
    t2 = np.clip((ts - 0.5) * SHARP_K + 0.5, 0, 1)
    img[on] = (paint + t2[on, None] * d).round().clip(0, 255).astype(np.uint8)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('glb')
    ap.add_argument('dir')
    a = ap.parse_args()
    pos, uv, tri = le.glb_paint(a.glb)
    liveries = json.load(open(os.path.join(a.dir, 'liveries.json')))
    load = lambda name: np.asarray(Image.open(os.path.join(a.dir, next(l for l in liveries if l['name'] == name)['file'])).convert('RGB')).astype(np.int32)
    A, B = load(REF[0]), load(REF[1])
    size = A.shape[0]
    is_paint = np.abs(A - B).max(-1) > PAINT_DIFF
    is_dark = ~is_paint & (A.mean(-1) < LUM) & (A.max(-1) - A.min(-1) < SAT)
    p = pos[tri]
    ax = np.abs(p[:, :, 0])
    # (scrambled: as livery_even's, or spread over MAX_UV_PX texels or more - the sills' underside faces, stretched
    # across the whole texture: they read noise, whatever any texel is; not counted as reading texels)
    q = uv[tri] * size
    uv_px = np.abs((q[:, 1, 0] - q[:, 0, 0]) * (q[:, 2, 1] - q[:, 0, 1]) - (q[:, 1, 1] - q[:, 0, 1]) * (q[:, 2, 0] - q[:, 0, 0])) / 2
    mixed = le.scrambled(pos, uv, tri) | (uv_px >= MAX_UV_PX)
    print(f'{int(mixed.sum())} triangles with scrambled UVs left out')
    cr, cc, _ = lm.texel_points(pos, uv, tri, ~mixed, size)
    covered = np.zeros((size, size), bool)
    covered[cr, cc] = True
    inzone = np.zeros(len(tri), bool)
    force_dark = np.zeros(len(tri), bool)
    force_paint = np.zeros(len(tri), bool)
    for z in ZONES:
        sel = ((ax >= z['x'][0]) & (ax <= z['x'][1]) & (p[:, :, 1] >= z['y'][0]) & (p[:, :, 1] <= z['y'][1])
               & (p[:, :, 2] >= z['z'][0]) & (p[:, :, 2] <= z['z'][1])).all(1) & ~mixed
        inzone |= sel
        if z.get('dark'):
            force_dark |= sel
        if z.get('paint'):
            force_paint |= sel
        print(f"{z['name']}: {int(sel.sum())} triangles")
    # (the texels other triangles read, with their points: one far from a zone triangle's point is another part's)
    orr, occ, OP = lm.texel_points(pos, uv, tri, ~inzone & ~mixed, size)
    paint_px = np.zeros((size, size), bool)
    darks = []
    n_paint = n_dark = 0
    for t in np.nonzero(inzone)[0]:
        one = np.arange(len(tri)) == t
        r0, c0, P0 = lm.texel_points(pos, uv, tri, one, size)
        if len(r0):
            jr, jc = r0, c0
        else:
            q = (uv[tri[t]] * size).astype(int).clip(0, size - 1)
            jr, jc = q[:, 1], q[:, 0]
        r1, c1, P1 = lm.texel_points(pos, uv, tri, one, size, grow=GROW)
        free = ~covered[r1, c1]
        rr, cc_, PP = np.concatenate([r0, r1[free]]), np.concatenate([c0, c1[free]]), np.vstack([P0, P1[free]])
        if not len(rr):
            continue
        # (not a texel a triangle far off on the car reads too)
        far = np.zeros((size, size), bool)
        own = np.full((size, size, 3), np.nan)
        own[rr, cc_] = PP[:, :3]
        d = np.linalg.norm(OP[:, :3] - own[orr, occ], axis=1)
        far[orr[d > TEXEL_FAR], occ[d > TEXEL_FAR]] = True
        ok = ~far[rr, cc_]
        rr, cc_ = rr[ok], cc_[ok]
        if force_paint[t]:
            paint_px[rr, cc_] = True
            n_paint += 1
        elif force_dark[t] or is_dark[jr, jc].mean() > 0.5:
            darks.append((rr, cc_))
            n_dark += 1
        elif is_paint[jr, jc].mean() > 0.5:
            paint_px[rr, cc_] = True
            n_paint += 1
    print(f'{n_paint} triangles flat paint, {n_dark} flat trim')
    dark_px = np.zeros((size, size), bool)
    for r, c in darks:
        dark_px[r, c] = True
    # the sills' trim dark, for the square the broken-UV triangles read
    sill = np.zeros(len(tri), bool)
    for zr in SILL_TRIM['z']:
        sill |= ((ax >= SILL_TRIM['x'][0]) & (ax <= SILL_TRIM['x'][1]) & (p[:, :, 1] >= SILL_TRIM['y'][0])
                 & (p[:, :, 1] <= SILL_TRIM['y'][1]) & (p[:, :, 2] >= zr[0]) & (p[:, :, 2] <= zr[1])).all(1)
    sr_, sc_, _ = lm.texel_points(pos, uv, tri, sill & ~mixed, size)
    sill_dark = np.zeros((size, size), bool)
    sill_dark[sr_, sc_] = True
    sill_dark &= is_dark
    for (cu, cv), h in (SQUARE, PAINT_SQUARE):
        if covered[cv - h - 2:cv + h + 2, cu - h - 2:cu + h + 2].any():
            raise SystemExit('a square is on texture a triangle uses')
    sharp_masks = []
    for z in SHARP:
        sel = ((ax >= z['x'][0]) & (ax <= z['x'][1]) & (p[:, :, 1] >= z['y'][0]) & (p[:, :, 1] <= z['y'][1])
               & (p[:, :, 2] >= z['z'][0]) & (p[:, :, 2] <= z['z'][1])).all(1) & ~mixed & ~inzone
        m = le.footprint(uv, tri[sel], size) & ~le.footprint(uv, tri[~sel & ~mixed], size)
        sharp_masks.append(m)
        print(f"{z['name']}: {int(sel.sum())} triangles, {int(m.sum())} texels sharpened")
    # the pockets: their texels (own and free grown, not far off) with their depth, by their own triangle's point
    pk_r, pk_c, pk_t, pk_dark = [], [], [], []
    for z in POCKETS:
        sel = ((ax >= z['x'][0]) & (ax <= z['x'][1]) & (p[:, :, 1] >= z['y'][0]) & (p[:, :, 1] <= z['y'][1])
               & (p[:, :, 2] >= z['z'][0]) & (p[:, :, 2] <= z['z'][1])).all(1) & (ax.min(1) < z['rim']) & ~mixed
        fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
        fn = fn / np.maximum(np.linalg.norm(fn, axis=1), 1e-12)[:, None]
        # (the body's skin round the opening - flat, facing sideways, at the rim: not the pocket; its slanted dark
        # (the opening's drawn shape) kept, sharpened like the headlights)
        skin = sel & (np.abs(fn[:, 0]) > z['skin_nx']) & (ax.min(1) >= z['rim'] - 0.01)
        # (shaded by depth: only the rear wall - facing ahead or back - and the ceiling; the deep side wall and the
        # floor keep their drawn dark, whose slanted front edge is the opening's shape, sharpened like the skin)
        # (the ceiling too: its drawn paint ahead of the opening's slanted front, dark behind it)
        keep = sel & ~skin & (np.abs(fn[:, 2]) < z['wall_nz'])
        sel &= ~skin & ~keep
        for part in (skin, keep):
            sharp_masks.append(le.footprint(uv, tri[part], size) & ~le.footprint(uv, tri[~part & ~mixed], size))
        r0, c0, P0 = lm.texel_points(pos, uv, tri, sel, size)
        r1, c1, P1 = lm.texel_points(pos, uv, tri, sel, size, grow=GROW)
        free = ~covered[r1, c1]
        rr, cc_, PP = np.concatenate([r1[free], r0]), np.concatenate([c1[free], c0]), np.vstack([P1[free], P0])
        orr2, occ2, OP2 = lm.texel_points(pos, uv, tri, ~sel & ~mixed, size)
        own = np.full((size, size, 3), np.nan)
        own[rr, cc_] = PP[:, :3]
        far = np.zeros((size, size), bool)
        dd = np.linalg.norm(OP2[:, :3] - own[orr2, occ2], axis=1)
        far[orr2[dd > TEXEL_FAR], occ2[dd > TEXEL_FAR]] = True
        ok = ~far[rr, cc_]
        rr, cc_, PP = rr[ok], cc_[ok], PP[ok]
        pk_r.append(rr); pk_c.append(cc_)
        tt = np.clip((z['rim'] - np.abs(PP[:, 0])) / z['ramp'], 0, 1)
        # (the ceiling - the faces under the top lip, facing down: in its shadow, dark all over; was paint at its
        # outer edge, a strip of paint under the lip)
        down = sel & (fn[:, 1] < z['ceiling'])
        dr0, dc0, _ = lm.texel_points(pos, uv, tri, down, size, grow=GROW)
        ceil = np.zeros((size, size), bool)
        ceil[dr0, dc0] = True
        tt = np.where(ceil[rr, cc_], 1.0, tt)
        pk_t.append(tt)
        pk_dark.append((r0[is_dark[r0, c0]], c0[is_dark[r0, c0]]))
        print(f"{z['name']}: {int(sel.sum())} triangles, {len(rr)} texels shaded by depth")
    for l in liveries:
        f = os.path.join(a.dir, l['file'])
        img = np.asarray(Image.open(f).convert('RGB')).copy()
        was = img.copy()
        img[paint_px & ~dark_px] = le.hex_rgb(l['paint']).round().astype(np.uint8)
        for r, c in darks:
            src = is_dark[r, c]
            img[r, c] = (np.percentile(was[r[src], c[src]], TRIM_PCT, axis=0) if src.any() else np.array(HOUSING)).round().astype(np.uint8)
        for m in sharp_masks:
            hd = np.percentile(was[m & is_dark], TRIM_PCT, axis=0) if (m & is_dark).any() else np.array(HOUSING, float)
            sharpen_soft(img, was, m, le.hex_rgb(l['paint']), hd.astype(np.float32))
        (cu, cv), h = SQUARE
        img[cv - h:cv + h, cu - h:cu + h] = np.median(was[sill_dark], axis=0).round().astype(np.uint8)
        (cu, cv), h = PAINT_SQUARE
        img[cv - h:cv + h, cu - h:cu + h] = le.hex_rgb(l['paint']).round().astype(np.uint8)
        for rr, cc_, tt, (dr_, dc_) in zip(pk_r, pk_c, pk_t, pk_dark):
            dark = np.percentile(was[dr_, dc_], TRIM_PCT, axis=0)
            w = tt[:, None]
            img[rr, cc_] = (le.hex_rgb(l['paint']) * (1 - w) + dark * w).round().clip(0, 255).astype(np.uint8)
        changed = np.abs(img.astype(np.int16) - was).max(-1) > 0
        Image.fromarray(img).save(f, quality=90)
        print(f"{l['name']:8} {int(changed.sum())} texels set")


if __name__ == '__main__':
    main()
