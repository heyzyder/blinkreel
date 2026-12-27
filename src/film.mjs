// Opens a film: one JavaScript file whose default export says how big and long the picture is and how a frame is drawn.
//   export default { width, height, fps, duration, cuts: [seconds], fonts: [{ family, weight, style, file }], images: { name: "file.png" }, draw(ctx, t, { frame, images, width, height }) }
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {B, N, images, Unsupported, Canvas, Ctx, Path2, Mat, image, png, record} from "./dom.mjs";
import {addCss, addFace, forFilm} from "./font.mjs";
export {B, N, images, Unsupported};
class Offscreen extends Canvas {
  constructor(w, h) {
    super();
    this.width = w;
    this.height = h;
  }
}
Object.assign(globalThis, { OffscreenCanvas: Offscreen, Path2D: Path2, DOMMatrix: Mat, HTMLCanvasElement: Canvas, CanvasRenderingContext2D: Ctx });
export async function open(file) {
  file = path.resolve(file);
  const dir = path.dirname(file);
  forFilm(file);
  const mod = await import(pathToFileURL(file).href), film = mod.default ?? mod;
  if (typeof film.draw !== "function") throw new Error(`${file} exports no draw(ctx, t)`);
  const width = film.width ?? 1080, height = film.height ?? 1920, fps = film.fps ?? 30, frames = film.frames ?? Math.round(film.duration * fps);
  if (!(frames > 0)) throw new Error("the film needs a duration in seconds");
  const wide = Math.ceil(width / 16), high = Math.ceil(height / 16);
  if (width % 2 || height % 2 || width < 128 || height < 128 || wide > 128 || high > 128 || wide * high > 8704)
    throw new Error(`${width} x ${height} is not possible: even numbers, 128 to 2048 on a side, and no more points than 1920 x 1080`);
  if (!(fps > 0 && fps <= 60)) throw new Error("at most 60 frames per second");
  for (const f of film.fonts ?? []) {
    const p = path.resolve(dir, f.file);
    if (!fs.existsSync(p)) throw new Error("no font file " + p);
    /\.css$/i.test(p) ? addCss(p) : addFace(p, f.family, { weight: f.weight, style: f.style });
  }
  const pics = {};
  for (const [k, v] of Object.entries(film.images ?? {})) {
    const b = fs.readFileSync(path.resolve(dir, v));
    if (b.readUInt32BE(0) !== 0x89504e47) throw new Error(`only PNG pictures can be read, and ${v} is something else: ffmpeg -i ${v} -pix_fmt rgba ${v.replace(/\.\w+$/, "")}.png`);
    const p = png(b);
    pics[k] = { pic: p, width: p.width, height: p.height, naturalWidth: p.width, naturalHeight: p.height, complete: true };
  }
  const main = new Canvas();
  main.w = width;
  main.h = height;
  main.main = true;
  const info = { width, height, fps, frames, cuts: (film.cuts ?? []).map((s) => Math.round(s * fps)).filter((f) => f > 0 && f < frames) };
  if (film.setup) await film.setup({...info, images: pics });
  return {
    info,
    audio: film.audio ? path.resolve(dir, film.audio) : null,
    frame: (f) => record(main, (ctx) => film.draw(ctx, f / fps, {...info, frame: f, images: pics }))
  };
}
