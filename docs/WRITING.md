# Writing a film

A film is one JavaScript file. Its default export says how big and long the picture is and has a `draw` function that paints one moment of it.

```js
export default {
  width: 1080, height: 1920,      // 1920 x 1080, 1080 x 1080 and others work too, see "Sizes"
  fps: 60, duration: 4,           // seconds; or frames: 240
  fonts: [{ family: "Rubik", weight: 900, file: "fonts/rubik-latin-900-normal.woff2" }],
  images: { logo: "logo.png" },   // PNG files, handed to draw and setup (plain sRGB: colour labels inside the file are ignored)
  audio: "music.wav",             // anything ffmpeg can read; or --audio on the command line
  cuts: [1.5, 3],                 // seconds at which a new scene begins; helps the encoder

  setup({ images }) { },          // once in every thread, before the first frame
  draw(ctx, t, { frame, images, width, height }) {
    ctx.fillStyle = "#ff6647";
    ctx.fillRect(0, 0, width, height);
  },
};
```

All paths are relative to the film.

## The one rule

**A frame may only depend on `t`.** The frames are drawn by many threads at once and in no particular order, so nothing may be remembered from one frame to the next: no counters, no `Math.random()`, no clock. Use a function of a number instead of chance:

```js
const rnd = (i) => { const x = Math.sin(i * 127.1) * 43758.5453; return x - Math.floor(x); };
```

The canvas is empty and its state fresh at the beginning of every frame.

A canvas you draw in `setup()` (or at the top of the file) and never change again may be used in every frame, for example a texture that takes long to draw.

## Fonts and pictures

Every family and weight the film uses stands in `fonts`, one file each, as .ttf or .woff2. Fonts of the system are not found by name, but their files can be named: `C:/Windows/Fonts/arialbd.ttf`. Variable fonts have to be replaced by one file per weight. If a font has no letter for something, nothing is written and the letter is named.

Pictures are PNG files with 8 bits per channel. `ffmpeg -i photo.jpg -pix_fmt rgba photo.png` makes one from anything else.

Colours are written as in CSS: names, `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()`, `hsla()`.

## What can be drawn

Paths, `Path2D` (also from the text of an SVG path, `new Path2D("M4 4h16v16H4z")`, handy for icons), arcs, ellipses, rounded rectangles, fills, strokes, dashes, clips, linear and radial gradients, patterns, pictures, text in web fonts, shadows, `blur()`, `contrast()` and `saturate()` filters, all blend modes from `multiply` to `xor`, `globalAlpha`, transforms, and canvases inside canvases (`new OffscreenCanvas(w, h)`).

## What cannot

Conic gradients, `getImageData`, `isPointInPath`, `letterSpacing` in other units than px, `fillText` with a largest width, other filters, WebGL, and the DOM: there is no page, no CSS, no `document`. If a frame needs something of this kind, nothing is written and the message says which frame and what.

## Sizes

Even numbers from 128 to 2048 on a side, no more points in all than 1920 x 1080, up to 60 frames per second. The code for the card has to exist for each size. It comes ready for 1080x1920, 1920x1080, 1080x1080, 1080x1350, 1280x720 and 720x1280. For another size it is made once with NVIDIA's run-time compiler (`nvrtc64_*.dll`), which comes with the CUDA toolkit; if yours is somewhere else, say so in `BLINK_NVRTC`.

## Quality and size

`--qp 22` is the quality of moving pictures, lower is better and larger; `--qpi 14` is the quality of the first picture of a scene. The defaults are meant for uploading: platforms compress every film again, and what is missing in your file is missing twice in theirs.

## Very fine pictures

Room on the card is set aside for ordinary films. When a film has far more fine detail at one moment (hundreds of thin lines and a cut on every frame, say), Blinkreel tells you, starts again with as much room as that film needs, and still writes the film. To save the second start, give the room yourself: `BLINK_ROOM=2` in the environment (or `4`, `8`).
