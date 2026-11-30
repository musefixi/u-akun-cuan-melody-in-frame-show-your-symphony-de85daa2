"""Generate test-capture.png — a SYNTHETIC stand-in for the real
symphony-opus.pages.dev "Your Melody" screenshot.

It mimics the layout a real capture would have (dark panel, "Your Melody"
heading, Melody No., eight note glyphs on a staff with note names) so the
renderer can be tested end-to-end before the real registration capture
exists. The Melody No. here (042) is invented for the fixture only.
"""
from PIL import Image, ImageDraw, ImageFont
import math

W, H = 1200, 780
img = Image.new("RGB", (W, H), (16, 24, 40))
d = ImageDraw.Draw(img)

try:
    big = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 54)
    med = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 30)
    small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 24)
except OSError:
    big = med = small = ImageFont.load_default()

# panel
d.rounded_rectangle([24, 24, W - 24, H - 24], radius=28, outline=(212, 175, 105), width=3)
d.text((64, 56), "Your Melody", fill=(255, 255, 255), font=big)
d.text((64, 130), "Your personal eight-note melody", fill=(160, 175, 200), font=med)

# Melody No. pill
pill = "Melody No. 042"
tw = d.textlength(pill, font=med)
d.rounded_rectangle([W - 64 - tw - 48, 56, W - 64, 56 + 64], radius=32,
                    fill=(212, 175, 105))
d.text((W - 64 - tw - 24, 72), pill, fill=(16, 24, 40), font=med)

# staff
top, gap = 280, 34
for i in range(5):
    y = top + i * gap
    d.line([(80, y), (W - 80, y)], fill=(120, 135, 160), width=2)

# eight notes: C4 D4 E4 F4 G4 A4 B4 C5, rising then falling
notes = ["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5"]
steps = [0, 1, 2, 3, 4, 3, 2, 1]  # staff steps above the bottom line
for i, (name, st) in enumerate(zip(notes, steps)):
    cx = 150 + i * 130
    cy = top + 4 * gap - st * (gap // 2) - 8
    # note head (tilted ellipse)
    d.ellipse([cx - 20, cy - 13, cx + 20, cy + 13], fill=(255, 255, 255))
    # stem up
    d.line([(cx + 18, cy - 6), (cx + 18, cy - 110)], fill=(255, 255, 255), width=5)
    # flag
    d.arc([cx + 18, cy - 110, cx + 62, cy - 66], start=270, end=90,
          fill=(255, 255, 255), width=5)
    d.text((cx - 14, top + 5 * gap + 22), name, fill=(212, 175, 105), font=small)

d.text((64, H - 110), "SYMPHONY Prelude  ·  Prelude Pass",
       fill=(140, 155, 180), font=small)
img.save("/home/hatch/workspace/makefun/entry-melody-frame/test-capture.png")
print("saved test-capture.png", img.size)
