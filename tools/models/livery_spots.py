"""
A livery texture's navy paint made even: the generated texture's paint has lighter spots and mottling in it (like
dirt, or paint flaking off - the police SUV's hood, wings, front bumper, rear quarters), which showed in the game as
patchy colour. Run after the model is built (tools/models/police_suv.py writes the livery):

    python -I tools/models/livery_spots.py public/models/police-suv/police.jpg [--out OUT.jpg] [--mask MASK.png]

What it does:
- the paint's navy: its texels blue over red by NAVY_BLUE or more, darker than NAVY_DARK (0-255);
- where the paint is: the navy, closed over gaps up to CLOSE px (the spots in it), not the big islands beside it
  (the dark grey trim - sills, arches, bumpers, the push bar, window frames - its own colour, kept);
- in there, a texel lighter than the navy round it (its median over LOCAL px) by LIGHTER or more (a spot, a
  mottle) - not within EDGE px of the paint's edge (its blend into the trim beside it: done so, the trim got a navy
  outline) - or one in a small non-navy speck (up to SPECK px, mostly bordered by navy) that is not lamp red, is
  set to the navy round it. The navy darker than that (its panel lines, its shading) is kept.
"""
import argparse

import numpy as np
from PIL import Image
from scipy import ndimage

NAVY_BLUE = 8
NAVY_DARK = 90
CLOSE = 5
LIGHTER = 10
LOCAL = 31
EDGE = 2
SPECK = 400
BORDERED = 0.6


def even(img: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    rgb = img.astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = (r + g + b) / 3
    red = (r > 140) & (g < 100)
    navy = (b - r >= NAVY_BLUE) & (lum < NAVY_DARK) & ~red
    disk = np.hypot(*np.mgrid[-CLOSE:CLOSE + 1, -CLOSE:CLOSE + 1]) <= CLOSE
    paint = ndimage.binary_closing(navy, structure=disk)
    # the navy round each texel: its channels' local mean over the navy no lighter than its own median (the spots
    # left out of it), by normalised box filters
    navy_lum = np.median(lum[navy])
    base = navy & (lum <= navy_lum + LIGHTER / 2)
    w = ndimage.uniform_filter(base.astype(np.float32), LOCAL)
    local = np.stack([ndimage.uniform_filter(rgb[..., k] * base, LOCAL) for k in range(3)], -1) / np.maximum(w, 1e-6)[..., None]
    fallback = np.median(rgb[base], axis=0)
    local[w < 0.05] = fallback
    local_lum = local.mean(-1)
    inner = ndimage.binary_erosion(paint, iterations=EDGE)
    # lighter navy: spots and mottles in the paint
    fix = inner & navy & (lum > local_lum + LIGHTER)
    # small specks of something else in the paint (light grey, white), mostly bordered by navy
    other = paint & ~navy & ~red
    labels, n = ndimage.label(other)
    if n:
        sizes = ndimage.sum(np.ones_like(lum), labels, index=np.arange(1, n + 1))
        ring = ndimage.binary_dilation(other) & ~other
        ring_navy = ndimage.sum(navy & ring, ndimage.grey_dilation(labels, size=3) * ring, index=np.arange(1, n + 1))
        ring_all = ndimage.sum(ring, ndimage.grey_dilation(labels, size=3) * ring, index=np.arange(1, n + 1))
        keep = (sizes <= SPECK) & (ring_navy >= BORDERED * np.maximum(ring_all, 1))
        specks = keep[labels - 1] & (labels > 0)
        fix |= specks
    out = rgb.copy()
    out[fix] = local[fix]
    return out.clip(0, 255).astype(np.uint8), fix


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('--out')
    ap.add_argument('--mask')
    a = ap.parse_args()
    img = np.asarray(Image.open(a.src).convert('RGB'))
    out, fix = even(img)
    Image.fromarray(out).save(a.out or a.src, quality=90)
    if a.mask:
        m = img.copy()
        m[fix] = (255, 220, 0)
        Image.fromarray(m).save(a.mask)
    print(f'{fix.sum()} texels evened ({100 * fix.mean():.2f}%)')


if __name__ == '__main__':
    main()
