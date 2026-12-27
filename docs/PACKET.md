# The frame packet

What the script side (`src/dom.mjs`) hands to the native side (`native/geom.h`). If you want to draw with something else than a canvas, this is the place to plug in.

One packet per frame, five arrays of 64-bit floats. All coordinates are pixels of the canvas being drawn on, after the canvas transform. Colours are 0..1, not premultiplied. Index 0 of tables marked (1-based) means "none".

**P, paths.** Verb, then numbers: `0 x y` move, `1 x y` line, `2 cx cy x y` quadratic, `3 x1 y1 x2 y2 x y` cubic, `4` close, `5 cx cy ux uy vx vy a0 a1` arc: point(t) = c + u cos t + v sin t for t from a0 to a1 (either direction); if the subpath has a current point a line joins it to the arc's start, otherwise the arc starts one.

**C, clips (1-based), 4 numbers each:** path start, path end (positions in P), rule (0 nonzero, 1 evenodd), parent clip (0 none). A drawing is limited by its clip and all parents.

**G, gradients:** at an offset: kind (1 linear, 2 radial), x0, y0, r0, x1, y1, r1, n, then n times (offset, r, g, b, a). In the user space of the inverse matrix below.

**X, extras:** loose numbers (dash lists, figure shading), referred to by offset.

**D, drawings, 56 numbers each, in painting order over all canvases:**

| index | meaning |
|---|---|
| 0 | kind: 1 fill, 2 stroke, 3 picture (paste of another canvas or an image), 4 shaded figure |
| 1, 2 | path start and end in P (for 3: the target quad; for 4: the box) |
| 3 | rule: 0 nonzero, 1 evenodd |
| 4 | clip (1-based) |
| 5 | blend: 0 source-over, 1 multiply, 2 screen, 3 lighter, 4 destination-over, 5 destination-out, 6 source-atop, 7 source-in, 8 overlay, 9 lighten, 10 darken, 11 soft-light, 12 hard-light, 13 clear, 14 copy, 15 destination-in, 16 source-out, 17 destination-atop, 18 xor |
| 6 | alpha of the whole drawing |
| 7 | paint: 0 colour, 1 gradient, 2 repeating picture (pattern) |
| 8..11 | r g b a |
| 12 | gradient's offset in G |
| 13..18 | inverse matrix a b c d e f: device pixel -> gradient space, or -> source pixel for pictures and patterns |
| 19..22 | line width (user units), cap (0 butt, 1 round, 2 square), join (0 miter, 1 round, 2 bevel), miter limit |
| 23..26 | user -> device matrix a b c d at the time of the stroke |
| 27, 28, 29 | dash: offset in X, count (0 none), dash phase (user units) |
| 30 | blur filter: sigma in pixels (CSS `blur(n px)`: sigma = n), 0 none |
| 31..37 | shadow: sigma (= shadowBlur / 2, at most 128), dx, dy, r, g, b, a (a = 0: none) |
| 38, 39 | source: index in L or image id; which: 0 canvas layer, 1 image |
| 40..43 | source rectangle x0 y0 x1 y1 (nothing outside is read; edges are clamped when smoothing) |
| 44 | smoothing: 0 nearest, 1 bilinear |
| 45, 46 | contrast, saturate filter (1, 1 none) |
| 47..51 | tint: 1 = use only the source's alpha, coloured r g b a |
| 52 | shaded figure: offset in X |
| 53 | letters: 0 for shapes, else 1 + the lightness of the ink (0..1): the browser draws dark and light letters with different weight |
| 54 | letters with a shadow: how many letters share a place of the glow (each is blurred by itself), else 0 |
| 55 | free, 0 |

**Shaded figure (kind 4)**: cel shadow, rim light, highlight and outline of a flat figure in one go (no canvas call makes it yet; it is there for libraries that draw such figures): source layer F (38), X at 52: `dx0 dy0 dx1 dy1 dx2 dy2` (whole pixels: cel shadow, rim, highlight), three times `r g b a`, ink `r g b`, outline width, box `x y w h`, alpha A.

**L, layers, 8 numbers each, in the order they became readable; the last one is the finished frame:** width, height, start and end in LI, base layer (index or -1: the layer whose pixels this one starts from), 0, 0, 0. A layer may be at most 2048 pixels wide. **LI:** drawing numbers of every layer in painting order. A layer only reads layers with a smaller index.

Images: `{ id, width, height, rgba }` handed over once.
