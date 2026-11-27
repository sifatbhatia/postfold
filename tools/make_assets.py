"""Turn the exported logo files (RGBA with transparent background) into app assets.
usage: python tools/make_assets.py <icon.png> <wordmark.png>
"""
import os
import sys
from PIL import Image

icon_src, word_src = sys.argv[1], sys.argv[2]


def trim(img):
    return img.crop(img.getchannel("A").point(lambda v: 255 if v > 40 else 0).getbbox())


def square(img, size, fill=0.96):
    side = int(size * fill)
    img = img.copy()
    img.thumbnail((side, side), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.paste(img, ((size - img.width) // 2, (size - img.height) // 2), img)
    return canvas


def recolor(img, color):
    out = Image.new("RGBA", img.size, color + (0,))
    out.putalpha(img.getchannel("A"))
    return out


icon = trim(Image.open(icon_src).convert("RGBA"))
square(icon, 1024).save("app-icon.png")
os.makedirs("src/assets", exist_ok=True)
square(icon, 256, 1.0).save("src/assets/logo-mark.png")
word = trim(Image.open(word_src).convert("RGBA"))
word.thumbnail((900, 300), Image.LANCZOS)
recolor(word, (17, 20, 26)).save("src/assets/wordmark-dark.png")
recolor(word, (255, 255, 255)).save("src/assets/wordmark-light.png")
print("ok", icon.size, word.size)
