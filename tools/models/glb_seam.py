"""
A car model's centre seam made smooth, in its GLB as it is (normals only, edited in place - no rebuild): the generated
body is mirrored and joined by a strip 8 mm wide down the middle (vertices at x 0 and +-0.004), the centre ones'
normals tipped down (about (0, -0.7, -0.7) where the bumper round them faces ahead) - a dark line down the muscle
car's front bumper and grille. Each centre vertex (|x| under ON) in SEAM gets the mean normal of the vertices beside
it (BESIDE: both halves'), with no sideways part (x 0).

    python -I tools/models/glb_seam.py public/models/muscle-car.glb

Run again: the same file (the vertices beside the centre are not changed, so the means are the same).
"""
import argparse
import json
import struct

import numpy as np

ON = 1e-3
# (the front, below the hood's edge: its bumper, grille, lip)
SEAM = dict(z1=-1.75, y1=0.2)
# (the vertices beside the centre line: |x| up to `x`, within `yz` of it up and along)
BESIDE = dict(x=0.01, yz=0.003)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('glb')
    a = ap.parse_args()
    b = bytearray(open(a.glb, 'rb').read())
    jlen = struct.unpack_from('<I', b, 12)[0]
    j = json.loads(bytes(b[20:20 + jlen]))
    bin0 = 20 + jlen + 8
    body = next(n for n in j['nodes'] if n.get('name') == 'body')
    total = 0
    for prim in j['meshes'][body['mesh']]['primitives']:
        if j['materials'][prim['material']]['name'] != 'paint':
            continue
        views = []
        for k in ('POSITION', 'NORMAL'):
            acc = j['accessors'][prim['attributes'][k]]
            v = j['bufferViews'][acc['bufferView']]
            if v.get('byteStride', 12) != 12:
                raise SystemExit('interleaved attributes: not handled')
            views.append((bin0 + v.get('byteOffset', 0) + acc.get('byteOffset', 0), acc['count']))
        (po, n), (no, _) = views
        pos = np.frombuffer(bytes(b[po:po + n * 12]), np.float32).reshape(-1, 3)
        nor = np.frombuffer(bytes(b[no:no + n * 12]), np.float32).reshape(-1, 3).copy()
        on = (np.abs(pos[:, 0]) < ON) & (pos[:, 2] < SEAM['z1']) & (pos[:, 1] < SEAM['y1'])
        idx = np.flatnonzero(on)
        done = 0
        was = nor.copy()
        beside = np.flatnonzero((np.abs(pos[:, 0]) >= ON) & (np.abs(pos[:, 0]) <= BESIDE['x']) & (pos[:, 2] < SEAM['z1']))
        for i in idx:
            nb = beside[np.abs(pos[beside, 1:] - pos[i, 1:]).max(1) < BESIDE['yz']]
            if not len(nb):
                continue
            m = was[nb].astype(np.float64).mean(0)
            m[0] = 0
            l = np.linalg.norm(m)
            if l < 1e-6:
                continue
            nor[i] = m / l
            done += 1
        b[no:no + n * 12] = nor.astype(np.float32).tobytes()
        total += done
        print(f'{done} centre vertices of {len(idx)} smoothed')
    open(a.glb, 'wb').write(bytes(b))
    print(f'{total} normals set -> {a.glb}')


if __name__ == '__main__':
    main()
