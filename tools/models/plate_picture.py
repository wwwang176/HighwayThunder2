"""
The number plates' picture (glb_plate.mjs), one for every car: black frame, the game's name small along the top,
`HT·2` large and slanted below, black on white.

    python -I tools/models/plate_picture.py public/models/plate.png [--size 512 200]
"""
import argparse

from PIL import Image, ImageDraw, ImageFont

WHITE = (242, 242, 240)
INK = (16, 16, 16)
FONT = 'C:/Windows/Fonts/NotoSansTC-VF.ttf'


def font(px):
    f = ImageFont.truetype(FONT, px)
    f.set_variation_by_axes([700])
    return f


def picture(w, h):
    """The plate at w x h px (drawn 4x, shrunk)."""
    s = 4
    W, H = w * s, h * s
    img = Image.new('RGB', (W, H), WHITE)
    d = ImageDraw.Draw(img)
    k = H / 400
    frame = round(14 * k)
    d.rectangle([round(16 * k), round(16 * k), W - 1 - round(16 * k), H - 1 - round(16 * k)], outline=INK, width=frame)
    d.text((W / 2, 80 * k), 'HIGHWAY THUNDER', font=font(round(60 * k)), fill=INK, anchor='mm')
    big = Image.new('L', (W, H), 0)
    b = ImageDraw.Draw(big)
    f, px, mid = font(round(215 * k)), 215 * k, 248 * k
    gap, r = 0.32 * px, 0.055 * px  # the dot between HT and 2 (the font's own is a CJK one, full width)
    left = (W - (b.textlength('HT', font=f) + gap + b.textlength('2', font=f))) / 2
    b.text((left, mid), 'HT', font=f, fill=255, anchor='lm')
    dot = left + b.textlength('HT', font=f) + gap / 2
    b.ellipse([dot - r, mid - r, dot + r, mid + r], fill=255)
    b.text((left + b.textlength('HT', font=f) + gap, mid), '2', font=f, fill=255, anchor='lm')
    slant = 0.18
    big = big.transform(big.size, Image.AFFINE, (1, slant, -slant * 248 * k, 0, 1, 0), resample=Image.BICUBIC)
    img.paste(Image.new('RGB', (W, H), INK), (0, 0), big)
    return img.resize((w, h), Image.LANCZOS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--size', nargs=2, type=int, default=[512, 200])
    a = ap.parse_args()
    picture(*a.size).save(a.out, optimize=True)


if __name__ == '__main__':
    main()
