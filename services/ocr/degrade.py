"""Make a clean page image look like a cheap scan (rotate, blur, noise, JPEG) for OCR demos."""
import sys, random
from PIL import Image, ImageFilter
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('L').rotate(0.6, expand=True, fillcolor=255).filter(ImageFilter.GaussianBlur(0.9))
px = im.load(); w, h = im.size; random.seed(3)
for _ in range(w * h // 30):
    x, y = random.randrange(w), random.randrange(h)
    px[x, y] = max(0, min(255, px[x, y] + random.randint(-45, 45)))
im.save(out, quality=38)
