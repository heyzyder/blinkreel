// Makes the code for the card ahead of time, so that nobody needs NVIDIA's compiler:
//   node native/kernels.mjs                                    the usual sizes for all kinds of cards
//   node native/kernels.mjs 1280x720 sm_120                    one size, one kind (sm_86: RTX 30, sm_89: RTX 40, sm_120: RTX 50)
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {compiler} from "../src/outside.mjs";
const self = fileURLToPath(import.meta.url), dir = path.dirname(self), [size, arch, now] = process.argv.slice(2);
if (now) {
  const [w, h] = size.split("x").map(Number);
  createRequire(import.meta.url)("./blink.node").compile(dir, compiler(), arch, w, h);
  process.exit(0);
}
const sizes = size ? [size] : ["1080x1920", "1920x1080", "1080x1080", "1080x1350", "1280x720", "720x1280"],
      kinds = arch ? [arch] : ["sm_120", "sm_89", "sm_86"], jobs = kinds.flatMap((a) => sizes.map((s) => [s, a]));
await Promise.all([0, 1, 2].map(async () => {
  for (let j; (j = jobs.shift());) {
    const t = performance.now(), code = await new Promise((r) => spawn(process.execPath, [self, ...j, "now"], { stdio: "inherit" }).on("close", r));
    console.log(j.join(" "), code ? "failed" : `ready after ${((performance.now() - t) / 1000).toFixed(0)} s`);
  }
}));
