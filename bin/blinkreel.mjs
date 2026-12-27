#!/usr/bin/env node
// blinkreel <film.js> <out.mp4> [--audio sound.wav] [--qp 22] [--qpi 14] [--threads 10] [--repeat 1]
// Draws and codes a film without a browser. Script threads run the film's draw(ctx, t), the graphics card draws the shapes and writes the H.264.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire, enableCompileCache, flushCompileCache} from "node:module";
import {Worker, isMainThread, workerData, parentPort} from "node:worker_threads";
import {fileURLToPath} from "node:url";

const SELF = fileURLToPath(import.meta.url), ROOT = path.dirname(path.dirname(SELF)), NATIVE = path.join(ROOT, "native");
const native = () => createRequire(import.meta.url)(process.env.BLINK_NODE || path.join(NATIVE, "blink.node"));
enableCompileCache(path.join(ROOT, "cache", "code"));  // Node keeps the compiled form of all scripts there

if (isMainThread)
  await render();
else
  await work();

async function render() {
  const t0 = performance.now(), opt = { qp: 22, qpi: 14, most: 110, repeat: 1, threads: 0 }, pos = [];
  for (let v = process.argv.slice(2), i = 0; i < v.length; i++)
    if (v[i].startsWith("--"))
      opt[v[i].slice(2)] = v[++i];
    else
      pos.push(v[i]);
  const [film, out] = pos.map((p) => path.resolve(p));
  if (!out) {
    console.log("blinkreel <film.js> <out.mp4> [--audio sound.wav] [--qp 22] [--threads 10] [--repeat 1]");
    process.exit(2);
  }
  if (process.platform !== "win32") fail("so far only for Windows with an NVIDIA card");
  process.stdout.on("error", () => 0);
  try {
    os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL);
  } catch {}  // a render lasts a fraction of a second

  const { mp4 } = await import("../src/mp4.mjs"), { headers } = await import("../src/headers.mjs"), { sound, compiler } = await import("../src/outside.mjs"),
              card = native(), rtc = compiler();
  card.ahead(NATIVE, rtc, ...likely(film));  // the driver takes 0.1 s to wake up: it begins while the script threads are being made
  const flag = new Int32Array(new SharedArrayBuffer(4)), done = [];
  let info, over, refused = null, up = 0, ready;
  const all = new Promise((r) => ready = r);
  // each script thread first has to get up to speed, which costs more than a short film: ten of them finish first. A long film gets more as soon as its length is known
  const spare = Math.max(2, os.availableParallelism() - 2), team = [], hire = (n) => {
    while (team.length < n) {
      const w = new Worker(SELF, { execArgv: ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"], workerData: { film, me: team.length, of: n, flag } });
      team.push(w);
      listen(w);
    }
  };
  let begun;
  const first = new Promise((r) => begun = r), listen = (w) => {
    w.on("error", (e) => fail(e.stack || String(e)));
    w.on("message", (m) => {
      if (m.broken) fail(m.broken);
      if (m.info) {
        if (!info && !+opt.threads && m.info.frames > 4000) hire(Math.min(20, spare));
        info = m.info;
        begun();
        if (++up === team.length) ready();
      } else if (m.js !== undefined) {
        refused ||= m.why;
        done.push(m);
        if (done.length === team.length) over();
      }
    });
  };
  hire(+opt.threads || Math.min(10, spare));
  await first;
  const { width, height, fps, frames, cuts, audio } = info, voice = sound(opt.audio ? path.resolve(opt.audio) : audio, frames / fps);
  const wrong = card.open(NATIVE, rtc, frames, new Int32Array([0, ...cuts]), +opt.most, +opt.qp, +opt.qpi, width, height);
  if (wrong) fail(wrong);
  await all;
  Atomics.store(flag, 0, 1);
  const ready_ = performance.now(), part = out + ".part";
  let last;
  for (let k = 0; k < +opt.repeat; k++) {
    done.length = 0;
    const a = performance.now(), end = new Promise((r) => over = r);
    card.begin(part);
    team.forEach((w) => w.postMessage("go"));
    await end;
    const r = card.finish();
    refused ||= r.bad;
    const more = /^room (\d+,\d+)$/.exec(refused ?? "");
    if (more) {
      // pictures with far more fine detail than usual: the card is given back and the film begun again with the room it asks for
      console.log("very fine pictures: beginning again with more room");
      card.free();
      const { status } = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: {...process.env, BLINK_ROOM: more[1] } });
      card.quit(status ?? 1);
    }
    if (refused) {
      card.drop();
      fs.rmSync(part, { force: true });
      fail("cannot draw this film exactly, so nothing was written: " + refused.split("\n")[0]);
    }
    const track = await voice;
    if (track?.error) console.error("no sound: " + track.error);
    save(card, r, { part, out, width, height, fps, mp4, headers, track: track?.sizes ? track : null });
    last = { ms: performance.now() - a, r };
    console.log(`${frames} frames, ${width} x ${height}, ${(frames / fps).toFixed(1)} s of film: drawn and coded in ${last.ms.toFixed(0)} ms (${
        (last.ms / frames).toFixed(3)} ms per frame), ${(fs.statSync(out).size / 1e6).toFixed(2)} MB`);
  }
  console.log(`${out} ready ${(performance.now() - t0 + 45).toFixed(0)} ms after the start (start-up ${(ready_ - t0).toFixed(0)} ms)`);  // + 45: Node itself
  if (opt.verbose)
    console.log(`script ${(done.reduce((s, m) => s + m.js, 0) / frames).toFixed(3)} + geometry ${
        (done.reduce((s, m) => s + m.put, 0) / frames).toFixed(3)} ms of one thread per frame; ${
        (last.r.shown / frames).toFixed(0)} tiles changed per frame; the card waited ${last.r.waited.toFixed(0)} ms`);
  await new Promise((r) => process.stdout.write("", r));
  // whoever waited has the film; what this run had to work out anew (letters, compiled scripts) is written down for the next one
  const kept = await Promise.all(team.map((w) => new Promise((r) => {
                                            w.on("message", (m) => "kept" in m && r(m.kept));
                                            w.postMessage("keep");
                                          })));
  if (kept.some(Boolean)) try {
      (await import("../src/font.mjs")).join(kept);
    } catch (e) { console.error("the letters were not stored: " + e.message); }
  flushCompileCache();
  card.quit(0);
}

// the size the film will probably have, read from its text: the right code for the card can then be loaded while the film is still being opened. A wrong guess costs a moment, nothing else
function likely(film) {
  let t = "";
  try {
    t = fs.readFileSync(film, "utf8");
  } catch { fail("no film at " + film); }
  const n = (k) => +(t.match(new RegExp(`\\b${k}\\s*[:=]\\s*(\\d+)`)) ?? [])[1] || 0, w = n("width") || n("W"), h = n("height") || n("H");
  return w >= 128 && h >= 128 && w <= 2048 && h <= 2048 && !(w % 2 || h % 2) ? [w, h] : [1080, 1920];
}

function save(card, r, { part, out, width, height, fps, mp4, headers, track }) {
  const ints = (b) => new Int32Array(b.buffer, b.byteOffset, b.length / 4), size = ints(Buffer.from(r.sizes)), first = [...ints(Buffer.from(r.first))],
        later = ints(Buffer.from(r.later)), key = ints(Buffer.from(r.key));
  const segs = first.map((f, i) => {
    const s = Array.from(size.subarray(f, first[i + 1] ?? size.length));
    return {
      key: !!key[i],
      sizes: s,
      spans: s.map(() => 1),
      later: r.delay ? Array.from(later.subarray(f, f + s.length)) : null,
      delay: r.delay
    };
  });
  const { head, weave } = mp4({ segs, w: width, h: height, fps, codec: "h264", config: headers("h264", r.head), audio: track }),
        wrong = card.save(part, head, track ? track.data : new Uint8Array(0), weave);
  if (wrong) fail(wrong);
  fs.renameSync(part, out);
}

// written at once and out at once: the card may still be at work
function fail(why) {
  fs.writeSync(2, "blinkreel: " + why + "\n");
  try {
    native().quit(1);
  } catch {}
  process.exit(1);
}

async function work() {
  const { open, B, N, images, Unsupported } = await import("../src/film.mjs"), { built } = await import("../src/font.mjs"), card = native(), K = Object.keys(B),
                                          count = new Uint32Array(7), { film, me, of, flag } = workerData, f = await open(film);
  let why = null, known = 0;
  const wrong = (e, i) => {
    const at = `frame ${i} (${(i / f.info.fps).toFixed(2)} s)`;
    parentPort.postMessage({
      broken: e instanceof Unsupported ? `${at} uses something that cannot be drawn exactly yet, so nothing was written: ${e.message}` :
                                         `the film's own code failed at ${at}\n${e.stack}`
    });
  };
  parentPort.postMessage({ info: {...f.info, audio: f.audio } });
  // while the card is being opened there is nothing to do but to get the script up to speed: frames from all over the film are drawn for nobody
  for (let i = Math.floor((me + .5) / of * f.info.frames); !Atomics.load(flag, 0); i = (i + 97) % f.info.frames) {
    try {
      await f.frame(i);
    } catch (e) { return wrong(e, i); }
  }
  parentPort.on("message", async (m) => {
    if (m === "keep") {
      const kept = built();
      if (kept || !me) flushCompileCache();
      parentPort.postMessage({ kept });
      return;
    }
    let js = 0, put = 0, i;
    while ((i = card.next()) >= 0) {
      const a = performance.now();
      try {
        await f.frame(i);
      } catch (e) { return wrong(e, i); }
      const b = performance.now();
      while (known < images.length) {
        const p = images[known++];
        card.image(p.width, p.height, new Uint8Array(p.rgba.buffer, p.rgba.byteOffset, p.rgba.length));
      }
      for (let k = 0; k < 7; k++) count[k] = N[K[k]];
      card.put(i, count, B.P, B.C, B.G, B.X, B.D, B.L, B.LI);
      js += b - a;
      put += performance.now() - b;
    }
    parentPort.postMessage({ js, put, why });
  });
}
