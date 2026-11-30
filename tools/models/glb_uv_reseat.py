"""
A car model's broken UVs reseated, in its GLB as it is (no rebuild): the `body` mesh's paint triangles spread over
MAX_UV_PX texels or more (the supercar's sills' undersides, its diffuser's sides, a wall under its hood - each
stretched across the whole texture), or stretched RATIO_MAX times the median low on the body (its sills' and wheel
arches' faces) - they read noise: specks along the sills and in the arches. Each gets three vertices of its own (the
same place and normal) reading one texel: SQUARE's centre (painted the sills' trim dark by livery_super.py), or
PAINT_SQUARE's (each livery's paint) when its neighbours' texels are mostly paint. Their shape is untouched; nothing
else changes.

    python -I tools/models/glb_uv_reseat.py public/models/supercar.glb public/models/supercar

Run again: nothing to do (no triangle spread that far is left). Run before livery_super.py.
"""
import argparse
import importlib.util
import json
import os
import struct

import numpy as np

_here = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('livery_super', os.path.join(_here, 'livery_super.py'))
ls = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ls)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('glb')
    ap.add_argument('dir', help='its liveries (liveries.json): which square each reads')
    a = ap.parse_args()
    b = open(a.glb, 'rb').read()
    jlen = struct.unpack_from('<I', b, 12)[0]
    j = json.loads(b[20:20 + jlen])
    blen = struct.unpack_from('<I', b, 20 + jlen)[0]
    binb = b[28 + jlen:28 + jlen + blen]
    views, accs = j['bufferViews'], j['accessors']
    body = next(n for n in j['nodes'] if n.get('name') == 'body')
    prim = next(p for p in j['meshes'][body['mesh']]['primitives'] if j['materials'][p['material']]['name'] == 'paint')
    keys = ['POSITION', 'NORMAL', 'TEXCOORD_0']
    if set(prim['attributes']) != set(keys):
        raise SystemExit(f"attributes {sorted(prim['attributes'])}: not handled")
    ids = [prim['attributes'][k] for k in keys] + [prim['indices']]
    for i in ids:
        v = views[accs[i]['bufferView']]
        if v.get('byteStride') or sum(x['bufferView'] == accs[i]['bufferView'] for x in accs) != 1:
            raise SystemExit('interleaved or shared buffer views: not handled')

    def read(i, dtype, n):
        acc = accs[i]
        o = views[acc['bufferView']].get('byteOffset', 0) + acc.get('byteOffset', 0)
        return np.frombuffer(binb, dtype=dtype, count=acc['count'] * n, offset=o).reshape(-1, n) if n > 1 else \
            np.frombuffer(binb, dtype=dtype, count=acc['count'], offset=o)

    P, N, U = read(ids[0], np.float32, 3).copy(), read(ids[1], np.float32, 3).copy(), read(ids[2], np.float32, 2).copy()
    it = {5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[accs[ids[3]]['componentType']]
    I = read(ids[3], it, 1).astype(np.int64).reshape(-1, 3)
    size = ls.TEX_SIZE
    q = U[I] * size
    area = np.abs((q[:, 1, 0] - q[:, 0, 0]) * (q[:, 2, 1] - q[:, 0, 1]) - (q[:, 1, 1] - q[:, 0, 1]) * (q[:, 2, 0] - q[:, 0, 0])) / 2
    tp = P[I]
    a3 = np.linalg.norm(np.cross(tp[:, 1] - tp[:, 0], tp[:, 2] - tp[:, 0]), axis=1) / 2
    ok = (area > 0) & (a3 > 1e-9)
    ratio = np.where(ok, area / np.maximum(a3, 1e-12), 0)
    med = np.median(ratio[ok])
    broken = (area >= ls.MAX_UV_PX) | ((ratio >= ls.RATIO_MAX * med) & (tp[:, :, 1] < ls.LOW_Y).all(1))
    bad = np.nonzero(broken)[0]
    if not len(bad):
        print('no broken UVs - nothing to do')
        return
    # each by its neighbours (the triangles sharing a corner with it, not broken): their texels mostly the paint (the
    # two liveries differ there) - the paint square; else the dark one
    from PIL import Image
    liv = json.load(open(os.path.join(a.dir, 'liveries.json')))
    load = lambda n: np.asarray(Image.open(os.path.join(a.dir, next(l for l in liv if l['name'] == n)['file'])).convert('RGB')).astype(np.int32)
    A, B = load(ls.REF[0]), load(ls.REF[1])
    is_paint = np.abs(A - B).max(-1) > ls.PAINT_DIFF
    key = np.round(P * 1e4).astype(np.int64)
    from collections import defaultdict
    at = defaultdict(set)
    for t in np.nonzero(~broken)[0]:
        for v in I[t]:
            at[tuple(key[v])].add(t)
    squares = []
    for t in bad:
        nb = set().union(*(at[tuple(key[v])] for v in I[t]))
        r, c, _ = ls.lm.texel_points(P, U, I, np.isin(np.arange(len(I)), list(nb)), size) if nb else ([], [], None)
        frac = is_paint[r, c].mean() if len(r) else 0.0
        squares.append(ls.PAINT_SQUARE if frac >= 0.5 else ls.SQUARE)
    newP, newN, newU = [P], [N], [U]
    base = len(P)
    for k, (t, sq) in enumerate(zip(bad, squares)):
        (cu, cv), _ = sq
        newP.append(P[I[t]])
        newN.append(N[I[t]])
        newU.append(np.tile(np.array([(cu + 0.5) / size, (cv + 0.5) / size], np.float32), (3, 1)))
        I[t] = base + 3 * k + np.arange(3)
    P, N, U = np.vstack(newP), np.vstack(newN), np.vstack(newU)
    n_paint = sum(sq is ls.PAINT_SQUARE for sq in squares)
    if len(P) > 65535:
        it = np.uint32
        accs[ids[3]]['componentType'] = 5125
    data = {accs[ids[0]]['bufferView']: P.astype(np.float32).tobytes(), accs[ids[1]]['bufferView']: N.astype(np.float32).tobytes(),
            accs[ids[2]]['bufferView']: U.astype(np.float32).tobytes(), accs[ids[3]]['bufferView']: I.astype(it).ravel().tobytes()}
    for i, n in zip(ids[:3], (len(P), len(N), len(U))):
        accs[i]['count'] = int(n)
    accs[ids[0]]['min'] = P.min(0).tolist()
    accs[ids[0]]['max'] = P.max(0).tolist()
    out, at = [], 0
    for vi, v in enumerate(views):
        chunk = data.get(vi, binb[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])
        v['byteOffset'], v['byteLength'] = at, len(chunk)
        out.append(chunk)
        at += len(chunk)
        pad = (-at) % 4
        out.append(b'\0' * pad)
        at += pad
    nb = b''.join(out)
    j['buffers'][0]['byteLength'] = len(nb)
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * ((-len(js)) % 4)
    head = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(nb))
    open(a.glb, 'wb').write(head + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(nb), 0x004E4942) + nb)
    print(f'{len(bad)} triangles reseated ({len(bad) - n_paint} on the dark square, {n_paint} on the paint one); {3 * len(bad)} vertices added -> {a.glb}')


if __name__ == '__main__':
    main()
