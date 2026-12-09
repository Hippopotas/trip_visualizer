"""Build the color terrain textures from Natural Earth II (NE2_50M_SR_W.tif, public domain).

    python3 build-color-terrain.py NE2_50M_SR_W.tif ../app/src/main/assets/www/data/relief

Writes
  color-w.jpg, color-e.jpg  land colors, 8192x4096 world split into two 4096x4096 halves
  ocean.jpg                 water colors, 4096x2048
The app draws the ocean texture over the whole globe, then the land texture clipped to the
crisp vector coastline. So each texture's colors are extended past the coastline (land into
the sea and sea into the land): a blurry raster coast never shows a halo along the vector one.
Colors are made a little richer than Natural Earth's soft pastels.
Needs numpy, scipy and Pillow.
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage

Image.MAX_IMAGE_PIXELS = None
src, out = sys.argv[1], sys.argv[2]

im = Image.open(src).convert('RGB').resize((8192, 4096), Image.LANCZOS)
a = np.asarray(im).astype(np.float32)
r, g, b = a[..., 0], a[..., 1], a[..., 2]
water = (b > r + 18) & (b >= g - 6)          # NE2 water is clearly blue; ice and land are not
water = ndimage.binary_opening(water, iterations=1)


def extend(img, keep, reach=16):
    """copy pixels just outside `keep` from their nearest pixel inside it; further out (never
    seen, the clip hides it) use one flat color, which also keeps the files small"""
    dist, (iy, ix) = ndimage.distance_transform_edt(~keep, return_indices=True)
    o = img[iy, ix]
    o[dist > reach] = img[keep].mean(axis=0)
    return o


def saturate(img, k, contrast=1.0, gain=1.0):
    gray = img.mean(axis=2, keepdims=True)
    o = gray + (img - gray) * k
    o = (o - 128) * contrast + 128
    return np.clip(o * gain, 0, 255)


land = saturate(extend(a, ~water), 1.45, 1.08, 0.97)
Image.fromarray(land[:, :4096].astype(np.uint8)).save(f'{out}/color-w.jpg', quality=84, optimize=True)
Image.fromarray(land[:, 4096:].astype(np.uint8)).save(f'{out}/color-e.jpg', quality=84, optimize=True)

sea = saturate(extend(a, water), 1.35, 1.12, 0.9)
Image.fromarray(sea.astype(np.uint8)).resize((4096, 2048), Image.LANCZOS).save(f'{out}/ocean.jpg', quality=82, optimize=True)
print('ok')
