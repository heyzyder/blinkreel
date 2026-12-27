<div align="center">

# Blinkreel

**Change your video. See it again one second later.**

For people who make videos with code, or let an AI write them.

<img src="docs/blink.webp" alt="One minute of video, made both ways on the same computer: the usual way needs 2 minutes 49 seconds, Blinkreel one second. Then a typo, a colour and a tall version, each finished in one second." width="720">

</div>

## The problem

You fix one typo. Now the whole video renders again, and you wait.

The usual way to turn animation code into a video is to open it in a browser, set the clock, take a screenshot, and do that again for every frame. One minute at 60 frames per second is 3,600 screenshots. On our PC that takes almost three minutes, for every change: a new colour, another price, the tall version for phones. Ten changes, and almost half an hour is gone.

So you look at a few stills instead of the video, or you stop improving it too early.

## The solution

Blinkreel skips the browser. Your code goes straight to the graphics card and comes out as an MP4.

| The same video: 1 minute, 1920x1080, 60 fps, 3,600 frames | Time | Per frame |
| --- | --- | --- |
| The usual way: a browser, one screenshot per frame, then ffmpeg | 2 min 49 s | 46.8 ms |
| **Blinkreel, the whole command from start to end** | **0.96 s, 176 times faster** | **0.27 ms** |

That changes how you work: you (or your AI) watch the real video after every change, try ten versions instead of one, and make every size, language and price from the same file.

The result is an ordinary MP4 (H.264 and AAC) that YouTube, TikTok, Instagram and the others take.

## Is it for you?

| Yes, if | No, if |
| --- | --- |
| your video is drawn with Canvas 2D code, or an AI writes that code for you | your video is a web page: HTML, CSS, SVG, WebGL. A tool that takes screenshots of a browser is the right one then |
| you have Windows 10 or 11 and an NVIDIA card (RTX 30, 40 or 50) | you work on a Mac, on Linux, or with an AMD or Intel card. Not yet |
| you want motion graphics, explainers, promos, charts, title cards, loops | you want to cut camera footage. There is no video playback inside a film |

## Start

### Let your AI do it

Paste this into Claude Code, Codex or whichever agent works on your PC, and say what the video is about:

> Make my video with https://github.com/heyzyder/blinkreel and read AGENTS.md there first.

[AGENTS.md](AGENTS.md) tells it how to write a film, render it, look at the result and move an existing canvas animation over.

### Or do it yourself

You need [Node.js](https://nodejs.org) 22.12 or newer, a current NVIDIA driver, and [ffmpeg](https://ffmpeg.org) in the path if your video has sound. There is nothing to install or build.

```
git clone https://github.com/heyzyder/blinkreel
cd blinkreel
node bin/blinkreel.mjs examples/menu/menu.js menu.mp4
```

That is the café video from the picture above. Open `examples/menu/menu.js`, change `SUMMER` or a price in the first lines, and run the last command again. `examples/menu/tall.js` is the same video for phones.

To render a film of your own without cloning: `npx github:heyzyder/blinkreel film.js film.mp4`. It works the same, but npx itself needs a few seconds each time.

A film is one file:

```js
export default {
  width: 1920, height: 1080, fps: 60, duration: 4,
  draw(ctx, t) {
    ctx.fillStyle = "tomato";
    ctx.fillRect(0, 0, 1920, 1080);
    ctx.fillStyle = "white";
    ctx.beginPath();
    ctx.arc(960, 800 - Math.abs(Math.sin(t * 5)) * 500, 120, 0, Math.PI * 2);
    ctx.fill();
  },
};
```

`t` is the time in seconds, and a frame may depend on nothing else, because many threads draw at once and in no order. Everything else is in [docs/WRITING.md](docs/WRITING.md).

## How it works

1. **Your code runs on many threads at once.** A small canvas (`src/dom.mjs`) stands in for the browser's. It paints nothing, it only notes paths, colours and matrices. Letters come out of the font file itself, with ligatures, kerning and hinting.
2. **Frames are compared with their neighbours.** Only the squares of 16 x 16 points where something changed are drawn again; the rest stays where it is on the card.
3. **The card draws the shapes** (`native/raster.cu`). It calculates how much of each point a shape covers instead of trying out samples, and writes video colours directly.
4. **The card also codes the video** (`native/enc.cu`), an H.264 encoder that works on many pieces of the film side by side. It does not use NVENC, the video chip on the card, which handles one frame after the other.
5. **The processor only packs the last bits** and writes the file.

No finished frame ever crosses from the card to the processor. That is where the time goes in the usual way.

## What you should know

- **Tested on one PC.** An RTX 5090 with a 32-thread processor. The code for RTX 30 and 40 cards is included but has never run on one, and slower machines will need longer. If you try it, please [tell us](https://github.com/heyzyder/blinkreel/issues) your card and the time.
- **Very close to Chrome, not identical.** In five frames of the café video, 98.7 % of the points are within one step (of 255) of what Chrome draws, 99.6 % within three. The rest are edges of shapes and letters.
- **It says no rather than guess.** If a film uses something that cannot be drawn exactly, nothing is written and you are told which frame and why.
- **Two renders are not the same byte for byte.** They differ in ways nobody can see (59 dB PSNR), so don't compare files by their checksum.
- **Version 0.1.**

## Options

```
node bin/blinkreel.mjs <film.js> <out.mp4> [--audio sound.wav] [--qp 22] [--qpi 14] [--threads 10] [--verbose 1]
```

`--qp` is the quality of moving pictures (lower is better and larger), `--qpi` that of the first picture of a scene. The café video is 17 MB; platforms compress it again, so a generous file is the right one to upload. `--threads` is chosen for you.

## Measure it yourself

```
npm install playwright && npx playwright install chromium
node test/browser.mjs usual examples/menu/menu.js usual.mp4
node bin/blinkreel.mjs examples/menu/menu.js menu.mp4 --verbose 1
python test/same.py examples/menu/menu.js 1920 1080 200,700,1300,2100,3400
```

The first two lines are only for the comparison. The last one compares single frames with Chrome's and needs Python with numpy and Pillow.

Our numbers are from 27 December 2026: GeForce RTX 5090, Ryzen 9 9950X3D2 (32 threads), Windows 11, Node 24, one way right after the other, on a PC that was also doing other work (processor 55 to 69 % busy). Blinkreel: from starting the command until it has ended, a new process each time, the middle of 5 runs (fastest 0.94 s, slowest 1.04 s). Both without sound. The very first run on a PC is slower, because scripts and letters are prepared once and kept in `cache/`.

## In this repository

| Folder | What |
| --- | --- |
| `bin/`, `src/` | the command, the canvas without a browser, fonts, MP4 |
| `native/` | the C++ and CUDA part. `blink.node` and `kernels/` are ready-made; `npm run build` and `npm run kernels` make them again |
| `AGENTS.md` | the short guide for an AI |
| `examples/` | `hello.js` to begin with, `menu/` the café video, `film/` the film about Blinkreel, `wide.js` for other sizes |
| `test/` | the comparison with Chrome |
| `docs/` | [writing a film](docs/WRITING.md), [the words of our film](docs/COPY.md), [the frame packet](docs/PACKET.md) for those who want to draw with something else than a canvas |

## Licence

[Apache 2.0](LICENSE). The fonts in the examples (Rubik, Archivo, Instrument Serif, Geist Mono) are under the [SIL Open Font License](examples/fonts/OFL.txt). In the film about Blinkreel the voice, the music and the sound effects were made with AI.
