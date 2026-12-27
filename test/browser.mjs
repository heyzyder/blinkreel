// The usual way, to compare with: opens the film in Chromium (Playwright) and photographs it.
//   node test/browser.mjs usual <film.js> <out.mp4> [--frames n] [--kind jpeg|png]   one screenshot per frame into ffmpeg, with a log of when each frame was done
//   node test/browser.mjs stills <film.js> <folder> <frame> <frame> ...              the canvas itself as PNG, to compare pictures
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
const ROOT = path.resolve(import.meta.dirname, ".."), { chromium } = createRequire(process.env.PLAYWRIGHT_AT || import.meta.url)("playwright"),
      [what, film, out, ...more] = process.argv.slice(2), opt = {}, rest = [];
for (let i = 0; i < more.length; i++)
  if (more[i].startsWith("--"))
    opt[more[i].slice(2)] = more[++i];
  else
    rest.push(+more[i]);
const kinds = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".html": "text/html",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".json": "application/json"
};
const server = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(new URL(q.url, "http://x").pathname));
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) {
    r.writeHead(404);
    return r.end();
  }
  r.writeHead(200, { "content-type": kinds[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(r);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const t0 = performance.now(), browser = await chromium.launch(), page = await browser.newPage();
page.on("pageerror", (e) => console.error("page:", e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/test/browser.html?film=/${path.relative(ROOT, path.resolve(film)).split(path.sep).join("/")}`);
await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
const info = await page.evaluate(() => window.info);
await page.setViewportSize({ width: info.width, height: info.height });
if (what === "stills") {
  fs.mkdirSync(out, { recursive: true });
  for (const f of rest) {
    const d = await page.evaluate(async (f) => {
      await show(f);
      return document.getElementById("c").toDataURL("image/png");
    }, f);
    fs.writeFileSync(path.join(out, `f${String(f).padStart(5, "0")}.png`), Buffer.from(d.slice(22), "base64"));
  }
  console.log(rest.length, "stills");
} else {
  const n = Math.min(+(opt.frames || info.frames), info.frames), kind = opt.kind || "jpeg",
        ff = spawn(
            "ffmpeg",
            [
              "-v",      "error",   "-y",     "-f",   "image2pipe", "-framerate", String(info.fps), "-c:v", kind === "png" ? "png" : "mjpeg", "-i", "-", "-c:v",
              "libx264", "-preset", "medium", "-crf", "18",         "-pix_fmt",   "yuv420p",        out
            ],
            { stdio: ["pipe", "inherit", "inherit"] }),
        log = [];
  for (let f = 0; f < n; f++) {
    await page.evaluate((f) => show(f), f);
    const b = await page.screenshot({ type: kind, ...(kind === "jpeg" ? { quality: 95 } : {}) });
    if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once("drain", r));
    log.push(Math.round(performance.now() - t0));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on("close", r));
  const all = performance.now() - t0;
  fs.writeFileSync(out + ".log.json", JSON.stringify({ frames: n, of: info.frames, kind, ms: Math.round(all), done: log }));
  console.log(`${n} frames in ${(all / 1000).toFixed(1)} s = ${(all / n).toFixed(1)} ms per frame; the whole film of ${info.frames}: about ${
      (all / n * info.frames / 1000).toFixed(0)} s`);
}
await browser.close();
server.close();
