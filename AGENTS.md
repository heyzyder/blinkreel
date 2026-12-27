# For an AI that makes a video with Blinkreel

Blinkreel turns Canvas 2D code into an MP4 without a browser. One minute of 1080p at 60 frames per second takes about a second, so render the whole film after every change and look at the real result.

## Check first

- Windows 10 or 11 (64 bit) and an NVIDIA card, RTX 30, 40 or 50: `nvidia-smi --query-gpu=name,driver_version --format=csv`
- Node.js 22.12 or newer: `node --version`
- ffmpeg, for sound and for looking at the result: `ffmpeg -version`

If the PC has no such card, or the video has to be a web page (HTML, CSS, SVG, WebGL), Blinkreel is the wrong tool. Say so and use one that takes screenshots of a browser.

```
git clone https://github.com/heyzyder/blinkreel
```

Nothing has to be installed or built. Keep the user's film in the user's own project, not in this repository.

## The loop

1. Write the film: one JavaScript file with a default export.
2. Render it: `node <blinkreel>/bin/blinkreel.mjs film.js film.mp4`
3. Look at it. One picture per second on a sheet, and single moments at full size:
   ```
   ffmpeg -y -i film.mp4 -vf "fps=1,scale=480:-1,tile=6x10" -frames:v 1 sheet.png
   ffmpeg -y -ss 12.5 -i film.mp4 -frames:v 1 moment.png
   ```
   Look for text that is cut off or too small, things that cover each other, empty moments, and pictures that come before or after their word.
4. Repair and render again. Then give the user the MP4.

## A film

```js
const rnd = (i) => { const x = Math.sin(i * 127.1) * 43758.5453; return x - Math.floor(x); };
const seg = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));   // 0 before a, 1 after b
const out = (x) => 1 - (1 - x) ** 4;                                    // fast, then gentle

export default {
  width: 1920, height: 1080, fps: 60, duration: 6,
  fonts: [{ family: "Title", weight: 700, file: "C:/Windows/Fonts/arialbd.ttf" }],
  images: { logo: "logo.png" },
  audio: "sound.wav",
  cuts: [3],
  draw(ctx, t, { frame, images, width, height }) {
    ctx.fillStyle = "#12204a";
    ctx.fillRect(0, 0, width, height);
    const k = out(seg(t, 0.2, 0.9));
    ctx.globalAlpha = k;
    ctx.fillStyle = "white";
    ctx.font = "700 160px Title";
    ctx.textAlign = "center";
    ctx.fillText("Hello", width / 2, height / 2 + (1 - k) * 80);
  },
};
```

Leave out `images`, `audio` and `cuts` if there are none. Paths are relative to the film.

**The one rule: a frame depends only on `t`.** Many threads draw frames in no particular order. No counters, no `Math.random()`, no `Date`, nothing that is added up from frame to frame. A ball that falls is `y = v * t + g * t * t / 2`, not `y += v`. Chance is `rnd(i)`.

**Fonts:** every family and weight that is used stands in `fonts`, as a .ttf or .woff2 file. Fonts of the system are not found by name, and variable fonts have to be replaced by one file per weight. A missing letter stops the render and is named. Make sure the user may use the font.

**Pictures:** PNG only, 8 bits per channel. Turn others into one: `ffmpeg -i photo.jpg -pix_fmt rgba photo.png`.

**Sizes** that work at once: 1920x1080, 1080x1920, 1080x1080, 1080x1350, 1280x720, 720x1280. Write the layout from `width` and `height`, and the other sizes are a second small file that exports the same film with other numbers (`examples/menu/tall.js`).

**What can and cannot be drawn** is in [docs/WRITING.md](docs/WRITING.md). In short: paths, icons from SVG path text (`new Path2D("M4 4h16v16H4z")`), text, gradients, patterns, shadows, blur, clips, all blend modes and canvases inside canvases work. Conic gradients, `getImageData`, `isPointInPath`, `letterSpacing`, WebGL and everything of a page (`document`, CSS) don't. The message says which frame and what, and nothing is written; draw that part another way, for example single letters at measured distances instead of `letterSpacing`.

## Sound

`audio` takes anything ffmpeg can read, and is cut to the length of the film. For a spoken film, make the voice first, note when each word begins, and let the pictures wait for the words: `examples/film/film.js` does that with `film.words.js`.

## Moving an existing canvas animation over

1. Find the loop (`requestAnimationFrame`) and turn its body into `draw(ctx, t)`.
2. Replace everything that grows from frame to frame by a function of `t`.
3. `document.createElement("canvas")` becomes `new OffscreenCanvas(w, h)`. A picture that never changes can be drawn once in `setup()` and used in every frame.
4. Text that was HTML becomes `fillText`, with its fonts declared.
5. Render, and compare one moment with the page.

## Working on Blinkreel itself

`npm run build` needs Visual Studio's C++ compiler, `npm run kernels` NVIDIA's run-time compiler from the CUDA toolkit; the ready-made files are enough for everything else. After a change to drawing, compare with Chrome: `python test/same.py <film.js> <width> <height> <frame>,<frame>`.
