"""
The muscle car's liveries' paint made even where the generated texture went wrong, in the texture: each paint job's
texture (liveries.json).

- Under its tail lamp bar (REAR: the faces whose middle is behind z0 and below y1, their texels grown by `grow`
  px): red specks
  smeared over the paint below the lamps (bright red, dark red, purple blends), grey-brown grime, brown blends where
  the paint meets the bumper and the lamps' bezel. Each of those triangles by what most of its texels are on the blue
  livery: the paint's (blue over red by FAMILY) - its texels (grown 1 px) each livery's flat paint; neutral
  (saturation under NEUTRAL: the bumper, the bezel) - its texels its own median grey; else (the lamps' red, under
  their plates) left. Whatever else reads them (the front apron's projected UVs overlap them); not the stripes
  (where the deck reaches in).
- The upper body (5): the tops in the stripes' band (TOPS), the hood scoop (SCOOP - the stripes stopped at it) and
  round the glass (FRAME_NEAR - the paint's dark fade there, a light edge in the striped liveries) repainted whole by
  where each texel is: the paint, or the stripes as measured on the hood ahead of and behind the scoop (STRIPE_ROWS,
  blue-white livery; the same |x| down the car) averaged over the texel's width across the car and softened SOFT_PX
  among the repainted texels (stretched triangles' texels span cm: a stripe edge across them stepped). Not big dark
  patches (trim, the scoop's intake, the glass's black edge), nor a texel a triangle far off reads too (TEXEL_FAR).
- Off the stripes' band (|x| over OFF_BAND), a striped livery its plain sibling's texels: the generator made the
  paint's dark fade at edges on the tops the stripes' colour - light dashes along the belt line and pillars.
- The rear deck's line (DECK): thin triangles across the deck reading a dark patch of the texture - a dark line across
  the stripes. Each of the deck's triangles there mostly dark (DARK_LUM, blue livery) has its texels repainted by
  where they are: paint, or the stripes as measured on the deck just ahead and behind (a texel some other triangle
  reads too left).

Triangles whose UVs are scrambled are left out throughout.

    python -I tools/models/livery_muscle.py public/models/muscle-car.glb public/models/muscle-car
"""
import argparse
import importlib.util
import json
import os
import struct

import numpy as np
from PIL import Image
from scipy import ndimage

_spec = importlib.util.spec_from_file_location('livery_even', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'livery_even.py'))
le = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(le)

REAR = dict(z0=2.0, y1=0.09, grow=2)  # (below the lamp bar, ~0.11 up: the slots above it, the deck's lines kept)
NEUTRAL, NEUTRAL_AREA = 35, 200
FAMILY = 25
SCOOP = dict(x1=0.26, z0=-1.42, z1=-0.74, y0=0.3)
STRIPE_ROWS = dict(ahead=(-1.62, -1.44), behind=(-0.72, -0.6), x1=0.7, bin=0.004)
DECK = dict(x1=0.65, y0=0.3, z0=1.6, z1=1.72, ahead=(1.48, 1.6), behind=(1.72, 1.85))
DARK_LUM = 80
RIM_BLUE = 30
# (m: triangles with a vertex this near the glass's - the cowl's lower slivers 1.25 cm off it)
FRAME_NEAR = 0.02
# (the tops: facing up by `up` or more, their middle above y0, every vertex within |x| x1 - the stripes' band, 0.36)
TOPS = dict(up=0.35, y0=0.25, x1=0.45)
TEXEL_FAR = 0.04
SOFT_PX = 0.4
HW_MAX = 0.004
BORDER_PX, BORDER_M = 2, 0.03
TRIM_LUM = 100
SLIVER_PX, TRIM_SLIVER = 3.0, 0.3
TRIM_PCT = 20  # (the trim's flat colour: the darker end of its own - its texels' blur toward the paint left out)
OFF_BAND = 0.40  # (m |x|: the stripes reach 0.364)


def glass_points(path):
    """The `body` mesh's glass primitive's vertex positions."""
    b = open(path, 'rb').read()
    jlen = struct.unpack_from('<I', b, 12)[0]
    j = json.loads(b[20:20 + jlen])
    bin0 = 20 + jlen + 8
    body = next(n for n in j['nodes'] if n.get('name') == 'body')
    prim = next(p for p in j['meshes'][body['mesh']]['primitives'] if j['materials'][p['material']]['name'] == 'glass')
    a = j['accessors'][prim['attributes']['POSITION']]
    v = j['bufferViews'][a['bufferView']]
    o = bin0 + v.get('byteOffset', 0) + a.get('byteOffset', 0)
    return np.frombuffer(b, dtype=np.float32, count=a['count'] * 3, offset=o).reshape(-1, 3)


def texel_points(pos, uv, tri, sel, size, grow=0):
    """For the texels whose centres the selected triangles cover (or come within `grow` px of: their points the
    triangle's nearest to them in UV): (rows, cols, their 3D points)."""
    rows, cols, pts = [], [], []
    for t in np.nonzero(sel)[0]:
        q = uv[tri[t]] * size - 0.5
        x0, y0 = np.floor(q.min(0) - grow).astype(int)
        x1, y1 = np.ceil(q.max(0) + grow).astype(int)
        xs, ys = np.meshgrid(np.arange(max(x0, 0), min(x1, size - 1) + 1), np.arange(max(y0, 0), min(y1, size - 1) + 1))
        P = np.stack([xs.ravel(), ys.ravel()], 1).astype(np.float64)
        a, b, c = q
        d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(d) < 1e-12:
            continue
        w1 = ((P[:, 0] - a[0]) * (c[1] - a[1]) - (P[:, 1] - a[1]) * (c[0] - a[0])) / d
        w2 = ((b[0] - a[0]) * (P[:, 1] - a[1]) - (b[1] - a[1]) * (P[:, 0] - a[0])) / d
        w0 = 1 - w1 - w2
        ins = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if grow:
            # (within `grow` px of the triangle: each such texel's point the triangle's nearest to it, in UV - its
            # barycentrics there)
            best_d = np.full(len(P), np.inf)
            best_w = np.zeros((len(P), 3))
            corners = [a, b, c]
            for i0, i1 in ((0, 1), (1, 2), (2, 0)):
                u, v = corners[i0], corners[i1]
                e = v - u
                l2 = max(float(e @ e), 1e-12)
                s = np.clip(((P - u) @ e) / l2, 0, 1)
                dd = np.linalg.norm(P - u - s[:, None] * e, axis=1)
                w = np.zeros((len(P), 3))
                w[:, i0], w[:, i1] = 1 - s, s
                better = dd < best_d
                best_d[better], best_w[better] = dd[better], w[better]
            out = ~ins & (best_d <= grow)
            w0, w1, w2 = (np.where(out, best_w[:, 0], w0), np.where(out, best_w[:, 1], w1), np.where(out, best_w[:, 2], w2))
            ins |= out
        if not ins.any():
            continue
        V = pos[tri[t]]
        rows.append(P[ins, 1].astype(int))
        cols.append(P[ins, 0].astype(int))
        # (with each texel's half width across the car: |x| over a texel - the triangle's map from UV to the car)
        J = np.linalg.solve(np.array([[b[0] - a[0], c[0] - a[0]], [b[1] - a[1], c[1] - a[1]]]).T, np.array([V[1, 0] - V[0, 0], V[2, 0] - V[0, 0]]))
        hw = 0.5 * (abs(J[0]) + abs(J[1]))
        pts.append(np.hstack([w0[ins, None] * V[0] + w1[ins, None] * V[1] + w2[ins, None] * V[2], np.full((int(ins.sum()), 1), hw)]))
    if not rows:
        return np.zeros(0, int), np.zeros(0, int), np.zeros((0, 4))
    return np.concatenate(rows), np.concatenate(cols), np.concatenate(pts)


def nearest_fill(img, fix, src):
    """Each `fix` texel set to the nearest `src` texel's colour."""
    if not fix.any() or not src.any():
        return
    _, (iy, ix) = ndimage.distance_transform_edt(~src, return_indices=True)
    img[fix] = img[iy[fix], ix[fix]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('glb')
    ap.add_argument('dir')
    a = ap.parse_args()
    pos, uv, tri = le.glb_paint(a.glb)
    liveries = json.load(open(os.path.join(a.dir, 'liveries.json')))
    load = lambda name: np.asarray(Image.open(os.path.join(a.dir, next(l for l in liveries if l['name'] == name)['file'])).convert('RGB'))
    blue, bw = load('blue').astype(np.int32), load('blue-white').astype(np.int32)
    size = blue.shape[0]
    p = pos[tri]
    fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    n = fn / np.maximum(np.linalg.norm(fn, axis=1), 1e-12)[:, None]
    mixed = le.scrambled(pos, uv, tri)
    ax = np.abs(p[:, :, 0])

    def own(sel):
        """A selection's texels, but those any other triangle reads."""
        return le.footprint(uv, tri[sel & ~mixed], size) & ~le.footprint(uv, tri[~sel & ~mixed], size)

    # 1: the red under the tail lamps (over what else reads it too: the front apron's projected UVs overlap it - paint
    # there as well; the lamps are plates of their own)
    rear = (p[:, :, 2].mean(1) >= REAR['z0']) & (p[:, :, 1].mean(1) <= REAR['y1'])
    rear_m = ndimage.binary_dilation(le.footprint(uv, tri[rear & ~mixed], size), iterations=REAR['grow'])
    paint_blue = le.hex_rgb(next(l for l in liveries if l['name'] == 'blue')['paint'])
    sat_b = blue.max(-1) - blue.min(-1)
    r_, g_, b_ = blue[..., 0], blue[..., 1], blue[..., 2]
    yellow = (r_ > 150) & (g_ > 0.6 * r_) & (b_ < 0.5 * r_)
    # each of those triangles by what most of its texels are on the blue livery: the paint's (blue over red by
    # FAMILY) - its texels each livery's flat paint; or neutral (saturation under NEUTRAL: the bumper, the lamps'
    # bezel) - its texels its own median grey; else (the lamps' red under their plates) left. Not the stripes (where
    # the deck reaches in).
    neutral = sat_b < NEUTRAL
    stripe_any = ndimage.binary_dilation((bw.mean(-1) > 150) & (np.abs(bw[..., 2] - bw[..., 0]) < 70), iterations=1)
    fam_tex = (b_ - r_ >= FAMILY)
    paint_px, grey_px = [], []
    for t in np.nonzero(rear & ~mixed)[0]:
        r, c, _ = texel_points(pos, uv, tri, np.arange(len(tri)) == t, size, grow=1.0)
        if not len(r):
            continue
        r0, c0, _ = texel_points(pos, uv, tri, np.arange(len(tri)) == t, size)
        judge_r, judge_c = (r0, c0) if len(r0) else (r, c)
        if fam_tex[judge_r, judge_c].mean() > 0.5:
            paint_px.append((r, c))
        elif neutral[judge_r, judge_c].mean() > 0.5:
            grey_px.append((r0 if len(r0) else r, c0 if len(c0) else c))
    family = np.zeros((size, size), bool)
    for r, c in paint_px:
        family[r, c] = True
    family &= ~stripe_any
    greys = [(r, c) for r, c in grey_px]
    print(f'the rear: {len(paint_px)} paint triangles, {len(greys)} grey ones')

    # 3: the hood scoop's stripes
    scoop = (ax <= SCOOP['x1']).all(1) & (p[:, :, 2] >= SCOOP['z0']).all(1) & (p[:, :, 2] <= SCOOP['z1']).all(1) & (p[:, :, 1] >= SCOOP['y0']).all(1)
    up = n[:, 1] > 0.5
    stripe_bw = (bw.mean(-1) > 170) & (np.abs(bw[..., 2] - bw[..., 0]) < 60)  # (white)
    nb = int(STRIPE_ROWS['x1'] / STRIPE_ROWS['bin']) + 1

    def profile(z0, z1, leave, label):
        """How much of each |x| bin is stripe, on the up-facing tops between z0 and z1 (the blue-white livery)."""
        tops = up & (p[:, :, 2] >= z0).any(1) & (p[:, :, 2] <= z1).any(1) & (ax <= STRIPE_ROWS['x1']).all(1) & ~mixed & ~leave
        r, c, P = texel_points(pos, uv, tri, tops, size)
        inz = (P[:, 2] >= z0) & (P[:, 2] <= z1)
        r, c, P = r[inz], c[inz], P[inz]
        bins = np.minimum((np.abs(P[:, 0]) / STRIPE_ROWS['bin']).astype(int), nb - 1)
        cnt = np.bincount(bins, minlength=nb)
        wht = np.bincount(bins, weights=stripe_bw[r, c].astype(float), minlength=nb)
        f = np.where(cnt > 0, wht / np.maximum(cnt, 1), np.nan)
        idx = np.arange(nb)
        good = ~np.isnan(f)
        out = np.interp(idx, idx[good], f[good])
        bands = np.flatnonzero(np.diff(np.concatenate([[0], (out > 0.5).astype(int), [0]])))
        print(f'stripes {label}, |x| from..to: ' + ', '.join(f'{bands[i] * STRIPE_ROWS["bin"]:.3f}..{bands[i + 1] * STRIPE_ROWS["bin"]:.3f}' for i in range(0, len(bands), 2)))
        return out

    def across(pr, P):
        """A stripe profile averaged over each texel's width across the car (P: n x 4, its |x| and half width) - a
        texel spanning a stripe's edge partly its colour, not a step (stretched slivers' texels span several cm)."""
        c = np.concatenate([[0.0], np.cumsum(pr)])
        hw = np.minimum(P[:, 3], HW_MAX)  # (capped: a thin stripe over a long texel washed out)
        lo = np.clip((np.abs(P[:, 0]) - hw) / STRIPE_ROWS['bin'], 0, nb)
        hi = np.clip((np.abs(P[:, 0]) + hw) / STRIPE_ROWS['bin'], 0, nb)
        at = lambda q: np.interp(q, np.arange(nb + 1), c)
        mid = pr[np.minimum((np.abs(P[:, 0]) / STRIPE_ROWS['bin']).astype(int), nb - 1)]
        return np.where(hi - lo > 1, (at(hi) - at(lo)) / np.maximum(hi - lo, 1e-9), mid)

    prof = {k: profile(*STRIPE_ROWS[k], scoop, f'{k} of the scoop') for k in ('ahead', 'behind')}
    gprof = (prof['ahead'] + prof['behind']) / 2

    # 4: the deck's shut line
    # (the line: thin triangles across the deck reading a dark patch - each of the deck's triangles there mostly
    # dark on the blue livery; their texels repainted by where they are: the stripes as on the deck round them)
    # (any facing: the line is a small step in the deck, facing back)
    deck = (ax <= DECK['x1']).all(1) & (p[:, :, 2] >= DECK['z0']).any(1) & (p[:, :, 2] <= DECK['z1']).any(1) & (p[:, :, 1] >= DECK['y0']).all(1) & ~mixed
    lum_blue = blue.mean(-1)
    line_t = np.zeros(len(tri), bool)
    for t in np.nonzero(deck)[0]:
        q = uv[tri[t]] * size
        smp = np.vstack([q, q.mean(0, keepdims=True)]).astype(int).clip(0, size - 1)
        if (lum_blue[smp[:, 1], smp[:, 0]] < DARK_LUM).mean() > 0.5:
            line_t[t] = True
    lr, lc, LP = texel_points(pos, uv, tri, line_t, size, grow=1.5)
    shared_l = le.footprint(uv, tri[~line_t & ~mixed], size)[lr, lc]
    lr, lc, LP = lr[~shared_l], lc[~shared_l], LP[~shared_l]
    dprof = {k: profile(*DECK[k], line_t, f'{k} of the deck line') for k in ('ahead', 'behind')}
    lfrac = (across(dprof['ahead'], LP) + across(dprof['behind'], LP)) / 2
    print(f'the deck\'s shut line: {int(line_t.sum())} triangles, {len(lr)} texels ({int(shared_l.sum())} shared, kept)')

    # 5: the upper body by where it is - the tops in the stripes' band, the scoop, round the glass (FRAME_NEAR): every
    # texel of their triangles (grown 1.5 px: thin faces read their neighbours) the paint, or the stripes as on the hood
    # (the same |x| down the whole car, over each texel's width) - but big dark patches (trim, the scoop's intake, the
    # glass's black edge: dark and neutral, NEUTRAL_AREA px or more) and a texel a triangle far off on the car reads too
    # (TEXEL_FAR: the UV islands' overlaps). Texels the triangles round them share at their seams repainted the same.
    gp = glass_points(a.glb)
    from scipy.spatial import cKDTree
    dist = cKDTree(gp).query(p.reshape(-1, 3), distance_upper_bound=1.0)[0].reshape(-1, 3).min(1)
    tops = (n[:, 1] > TOPS['up']) & (p[:, :, 1].mean(1) > TOPS['y0']) & (ax <= TOPS['x1']).all(1)
    zone = (tops | scoop | (dist < FRAME_NEAR)) & ~mixed
    # (a texel inside a triangle takes its point there; the grown ones only fill texels no triangle covers - a stretched
    # triangle's grown texel can be cm along it from where its neighbour's own texel is)
    zr0, zc0, ZP0 = texel_points(pos, uv, tri, zone, size)
    zr1, zc1, ZP1 = texel_points(pos, uv, tri, zone, size, grow=1.5)
    # (covered: a texel whose centre is inside some triangle - not a drawn outline: a 1 px sliver's own texels have
    # no centre inside it, and are what it reads)
    covered = np.zeros((size, size), bool)
    cr, cc, _ = texel_points(pos, uv, tri, ~mixed, size)
    covered[cr, cc] = True
    fill = ~covered[zr1, zc1]
    zr, zc, ZP = np.concatenate([zr1[fill], zr0]), np.concatenate([zc1[fill], zc0]), np.vstack([ZP1[fill], ZP0])
    # (free texels: only the thin faces beside them read them - not kept as dark trim even in a dark patch)
    is_free = np.concatenate([np.ones(int(fill.sum()), bool), np.zeros(len(zr0), bool)])
    # (the texels other triangles read, with their points: one far from the zone's own point there is another part's)
    orr, occ, OP = texel_points(pos, uv, tri, ~zone & ~mixed, size)
    zpt = np.full((size, size, 3), np.nan)
    zpt[zr, zc] = ZP[:, :3]
    far = np.linalg.norm(OP[:, :3] - zpt[orr, occ], axis=1) > TEXEL_FAR
    clash = np.zeros((size, size), bool)
    clash[orr[far], occ[far]] = True
    dark_n = (sat_b < NEUTRAL) & (blue.mean(-1) < DARK_LUM)
    lab, k = ndimage.label(dark_n)
    big_dark = np.concatenate([[False], ndimage.sum(np.ones_like(lab), lab, range(1, k + 1)) >= NEUTRAL_AREA])[lab]
    # (the zone's trim - its triangles mostly dark and neutral on the blue livery: the rear window's seal, the scoop's
    # intake - not paint: each one flat, the darker end of its own colour (TRIM_PCT); their texels out of the paint's)
    dark_soft = (sat_b < NEUTRAL) & (blue.mean(-1) < TRIM_LUM)
    trims = []
    trim_px = np.zeros((size, size), bool)
    for t in np.nonzero(zone)[0]:
        one = np.arange(len(tri)) == t
        r0, c0, _ = texel_points(pos, uv, tri, one, size)
        if not len(r0):
            q = (uv[tri[t]] * size).astype(int).clip(0, size - 1)
            r0, c0 = q[:, 1], q[:, 0]
        # (a sliver - under SLIVER_PX across in the texture, its few texels its neighbours' blur - trim at TRIM_SLIVER)
        qa, qb, qc = uv[tri[t]] * size
        area2 = abs((qb[0] - qa[0]) * (qc[1] - qa[1]) - (qb[1] - qa[1]) * (qc[0] - qa[0]))
        across_px = area2 / max(np.linalg.norm(qb - qa), np.linalg.norm(qc - qb), np.linalg.norm(qa - qc), 1e-9)
        need = TRIM_SLIVER if across_px < SLIVER_PX and dist[t] < FRAME_NEAR else 0.5  # (the glass's seals)
        if dark_soft[r0, c0].mean() > need:
            # (its own texels, and the grown ones no triangle covers)
            # (a glass seal's sliver all of them - its few texels are its neighbours'; other trim only those no
            # triangle covers - an intake's grown texels can be what a bevel beside it reads)
            r1, c1, _ = texel_points(pos, uv, tri, one, size, grow=1.5)
            if need != TRIM_SLIVER:
                ok = ~covered[r1, c1]
                r1, c1 = r1[ok], c1[ok]
            rr_, cc_ = np.concatenate([r0, r1]), np.concatenate([c0, c1])
            trims.append((rr_, cc_))
            trim_px[rr_, cc_] = True
    # (nor a sliver's own texels - its neighbours' blur; trim ones are the trim's above)
    qq = uv[tri] * size
    a2 = np.abs((qq[:, 1, 0] - qq[:, 0, 0]) * (qq[:, 2, 1] - qq[:, 0, 1]) - (qq[:, 1, 1] - qq[:, 0, 1]) * (qq[:, 2, 0] - qq[:, 0, 0]))
    longest = np.max(np.linalg.norm(qq - np.roll(qq, 1, axis=1), axis=2), axis=1)
    sliver = zone & (a2 / np.maximum(longest, 1e-9) < SLIVER_PX)
    sr_, sc_, _ = texel_points(pos, uv, tri, sliver, size)
    sliver_px = np.zeros((size, size), bool)
    sliver_px[sr_, sc_] = True
    keep = ~clash[zr, zc] & (~big_dark[zr, zc] | is_free | sliver_px[zr, zc]) & ~yellow[zr, zc] & ~trim_px[zr, zc]
    fr, fc, FP = zr[keep], zc[keep], ZP[keep]
    # (a trim's grown texels not the paint's repainted ones: those stay the paint's)
    painted = np.zeros((size, size), bool)
    painted[fr, fc] = True
    trims = [(r[~painted[r, c]], c[~painted[r, c]]) for r, c in trims]
    # (and the texels of the triangles round the zone, within BORDER_PX of its own in the texture and BORDER_M of it on
    # the car - its thin faces read them - each by its own triangle's point there)
    zmask = np.zeros((size, size), bool)
    zmask[zr0, zc0] = True
    near_tex = ndimage.binary_dilation(zmask, iterations=BORDER_PX)[orr, occ] & ~zmask[orr, occ]
    zv = cKDTree(p[zone].reshape(-1, 3))
    near_car = zv.query(OP[:, :3], distance_upper_bound=BORDER_M)[0] < BORDER_M
    b = near_tex & near_car & ~big_dark[orr, occ] & ~yellow[orr, occ] & ~clash[orr, occ]
    fr, fc, FP = np.concatenate([fr, orr[b]]), np.concatenate([fc, occ[b]]), np.vstack([FP, OP[b]])
    ffrac = across(gprof, FP)
    # (softened SOFT_PX in the texture, among the repainted texels only: stretched triangles' texels span cm along
    # the car - a straight stripe edge across them stepped; blurred over a texel as the generated texture's was)
    fm = np.zeros((size, size)); wm = np.zeros((size, size))
    fm[fr, fc] = ffrac; wm[fr, fc] = 1
    fs = ndimage.gaussian_filter(fm, SOFT_PX) / np.maximum(ndimage.gaussian_filter(wm, SOFT_PX), 1e-6)
    ffrac = fs[fr, fc]
    print(f'the upper body: {int(zone.sum())} triangles, {len(fr)} texels repainted ({int(clash[zr, zc].sum())} far off, {int(big_dark[zr, zc].sum())} dark trim kept)')

    # 6: off the stripes' band, a striped livery its plain sibling's (the same paint, no stripes): the generator made
    # the paint's dark fade at every edge on the tops the stripes' colour - light dashes along the belt line, the
    # pillars. Texels every triangle reading them is outside |x| OFF_BAND (grown 1 px).
    ar, ac, AP = texel_points(pos, uv, tri, ~mixed, size, grow=1.0)
    inside = np.zeros((size, size), bool)
    inside[ar[np.abs(AP[:, 0]) <= OFF_BAND], ac[np.abs(AP[:, 0]) <= OFF_BAND]] = True
    outside = np.zeros((size, size), bool)
    outside[ar, ac] = True
    outside &= ~inside
    print(f'off the stripes\' band: {int(outside.sum())} texels as the plain livery')
    done = {}
    order = sorted(liveries, key=lambda l: bool(l.get('stripe')))  # (the plain ones first)
    for l in order:
        f = os.path.join(a.dir, l['file'])
        img = np.asarray(Image.open(f).convert('RGB')).copy()
        was = img.copy()
        pc = le.hex_rgb(l['paint'])
        img[family] = pc.round().astype(np.uint8)
        for r, c in greys:
            img[r, c] = np.median(img[r, c], axis=0).round().astype(np.uint8)
        st = le.hex_rgb(l['stripe']) if l.get('stripe') else pc
        w = ffrac[:, None]
        img[fr, fc] = (pc * (1 - w) + st * w).round().clip(0, 255).astype(np.uint8)
        for r, c in trims:
            # (its colour from its dark texels only - not the paint's blur into it)
            src = dark_soft[r, c]
            img[r, c] = np.percentile(img[r[src], c[src]] if src.any() else img[r, c], TRIM_PCT, axis=0).round().astype(np.uint8)
        w = lfrac[:, None]
        img[lr, lc] = (pc * (1 - w) + st * w).round().clip(0, 255).astype(np.uint8)
        sib = next((m['name'] for m in liveries if not m.get('stripe') and m['paint'] == l['paint']), None)
        if l.get('stripe') and sib in done:
            img[outside] = done[sib][outside]
        done[l['name']] = img
        changed = np.abs(img.astype(np.int16) - was).max(-1) > 0
        Image.fromarray(img).save(f, quality=90)
        print(f"{l['name']:12} {int(changed.sum())} texels set")


if __name__ == '__main__':
    main()
