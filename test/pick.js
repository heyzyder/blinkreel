// some frames of a film as a film of their own:  FILM=<film.js> FRAMES=30,207,330
import path from "node:path";
import {pathToFileURL} from "node:url";
const at = path.resolve(process.env.FILM), film = (await import(pathToFileURL(at).href)).default, list = process.env.FRAMES.split(",").map(Number),
      own = (f) => path.resolve(path.dirname(at), f), fps = film.fps ?? 30;
export default {
  ...film,
  fps,
  audio: null,
  duration: undefined,
  frames: list.length,
  cuts: list.map((_, i) => i / fps).slice(1),
  fonts: (film.fonts ?? []).map((f) => ({...f, file: own(f.file)})),
  images: Object.fromEntries(Object.entries(film.images ?? {}).map(([k, v]) => [k, own(v)])),
  draw: (c, t, o) => film.draw(c, list[o.frame] / fps, {...o, frame: list[o.frame]})
};
