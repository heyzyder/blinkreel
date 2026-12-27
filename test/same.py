# How close are our drawings to Chrome's?  python test/same.py <film.js> <width> <height> <frame>,<frame>,...
# Chrome: the canvas as PNG, turned into the same video colours (BT.709, brightness 16-235) that our kernels write. Ours: the finished drawings before they are coded (BLINK_RAW).
import os, subprocess, sys, tempfile
import numpy as np
from PIL import Image
film, w, h, frames = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]; root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); tmp = os.path.join(root, "tmp", "same"); os.makedirs(tmp, exist_ok=True); H = (h + 15) // 16 * 16
subprocess.run(["node", root + "/test/browser.mjs", "stills", film, tmp, *frames.split(",")], check=True, stdout=subprocess.DEVNULL)
subprocess.run(["node", root + "/bin/blinkreel.mjs", root + "/test/pick.js", tmp + "/x.mp4"], check=True, stdout=subprocess.DEVNULL, env={**os.environ, "FILM": film, "FRAMES": frames, "BLINK_RAW": tmp + "/x.raw"})
raw = np.fromfile(tmp + "/x.raw", np.uint8).reshape(-1, H * 3 // 2, w); total = np.zeros(256, np.int64)
for i, f in enumerate(frames.split(",")):
    a = np.asarray(Image.open(f"{tmp}/f{int(f):05d}.png").convert("RGB")).astype(np.float64); y = np.floor(16.5 + (219 / 255) * (a @ [.2126, .7152, .0722])).astype(int); d = np.abs(y - raw[i, :h].astype(int)); c = np.bincount(d.ravel(), minlength=256); total += c
    print(f"frame {f:>5}: equal {c[0] / c.sum():7.2%}  within 1: {c[:2].sum() / c.sum():7.2%}  within 3: {c[:4].sum() / c.sum():7.2%}  more than 16: {c[17:].sum() / c.sum():.4%}  most {np.nonzero(c)[0].max()}")
print(f"all: equal {total[0] / total.sum():.2%}, within 1 step of 255: {total[:2].sum() / total.sum():.2%}, within 3: {total[:4].sum() / total.sum():.2%}, more than 16: {total[17:].sum() / total.sum():.4%}"); os.remove(tmp + "/x.raw")
