// What comes from outside: the sound (through ffmpeg, if there is any) and NVIDIA's kernel compiler (only needed for cards without a ready-made kernel file)
import {spawn} from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// the sound file as AAC, one entry per packet of 1024 samples
export function sound(file, seconds) {
  if (!file) return Promise.resolve(null);
  return new Promise((done) => {
    const p = spawn(
              "ffmpeg", ["-v", "error", "-i", file, "-t", String(seconds), "-vn", "-ac", "2", "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-f", "adts", "-"],
              { windowsHide: true }),
          out = [];
    let err = "";
    p.on("error", () => done({ error: "ffmpeg was not found" }));
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err += d);
    p.on("close", (c) => {
      if (c) return done({ error: err.trim().split("\n")[0] || "ffmpeg ended with " + c });
      const b = Buffer.concat(out), sizes = [], parts = [];
      let config = null;
      for (let i = 0; i + 7 <= b.length;) {
        const head = b[i + 1] & 1 ? 7 : 9, len = (b[i + 3] & 3) << 11 | b[i + 4] << 3 | b[i + 5] >> 5, type = (b[i + 2] >> 6) + 1, rate = b[i + 2] >> 2 & 15,
              ch = (b[i + 2] & 1) << 2 | b[i + 3] >> 6;
        config ||= Buffer.from([type << 3 | rate >> 1, (rate & 1) << 7 | ch << 3]);
        sizes.push(len - head);
        parts.push(b.subarray(i + head, i + len));
        i += len;
      }
      done({ sizes, data: new Uint8Array(Buffer.concat(parts)), config, rate: 48000, channels: 2, seconds });
    });
  });
}

// nvrtc64_*.dll: BLINK_NVRTC, an installed CUDA toolkit, or native/
export function compiler() {
  const at = process.env.BLINK_NVRTC;
  if (at) return at;
  const dirs = [
    path.join(import.meta.dirname, "../native"),
    ...(process.env.CUDA_PATH ? [path.join(process.env.CUDA_PATH, "bin"), path.join(process.env.CUDA_PATH, "bin/x64")] : [])
  ];
  for (const d of dirs)
    if (fs.existsSync(d)) {
      const f = fs.readdirSync(d).filter((f) => /^nvrtc64_\d+_\d+\.dll$/i.test(f)).sort().pop();
      if (f) return path.join(d, f);
    }
  return "";
}
