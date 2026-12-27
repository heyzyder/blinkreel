// node train.mjs <film.js> [<film.js> ...]: builds blink.node the slow way: a watched build renders the films (on 4 threads: more of them only wait for each other's counters), then the compiler lays the code out by what it saw (geometry 0.83 -> 0.70 ms per frame).
// After a change to a .h or .cpp file "node build.mjs blink.node" gives a plain build; this makes the final one.
import {execSync, spawnSync} from "node:child_process";
import path from "node:path";
import fs from "node:fs";
const d = import.meta.dirname, w = path.join(d, "train.tmp"), films = process.argv.slice(2);
if (!films.length) throw new Error("which films?");
const vs = ["C:/Program Files/Microsoft Visual Studio", "C:/Program Files (x86)/Microsoft Visual Studio"]
               .flatMap(
                   (b) => fs.existsSync(b) ?
                       fs.readdirSync(b).flatMap((y) => ["BuildTools", "Community", "Professional", "Enterprise"].map((e) => `${b}/${y}/${e}/VC`)) :
                       [])
               .filter((f) => fs.existsSync(f + "/Auxiliary/Build/vcvars64.bat"))
               .pop(),
      msvc = fs.readdirSync(vs + "/Tools/MSVC").sort().pop();
const build = (name, link) => {
  try {
    execSync(
        `"${
            path.win32.normalize(
                vs + "/Auxiliary/Build/vcvars64.bat")}" >nul && cl /nologo /LD /O2 /GL /arch:AVX2 /std:c++20 /EHsc /W2 blink.cpp /Fe:train.tmp\\${
            name}.node /Fo:train.tmp\\blink.obj /link /LTCG ${link}`,
        { cwd: d, shell: "cmd.exe", encoding: "utf8", stdio: "pipe" });
  } catch (e) {
    console.error(e.stdout.split("\n").filter((l) => /error/i.test(l)).join("\n"));
    process.exit(1);
  }
};
fs.rmSync(w, { recursive: true, force: true });
fs.mkdirSync(w);
build("watched", "/GENPROFILE:PGD=train.tmp\\blink.pgd");
for (const f of films) {
  const r = spawnSync(process.execPath, ["../bin/blinkreel.mjs", path.resolve(f), path.join(w, "t.mp4"), "--threads", "4"], {
    cwd: d,
    encoding: "utf8",
    env: {
      ...process.env,
      BLINK_EXIT: "1",
      BLINK_NODE: path.join(w, "watched.node"),
      PATH: `${path.win32.normalize(`${vs}/Tools/MSVC/${msvc}/bin/Hostx64/x64`)};${process.env.PATH}`
    }
  });
  if (r.status) {
    console.error(r.stdout, r.stderr);
    process.exit(1);
  }
  console.log("watched", path.basename(f));
}
build("final", "/USEPROFILE:PGD=train.tmp\\blink.pgd");
fs.copyFileSync(path.join(w, "final.node"), path.join(d, "blink.node"));
fs.rmSync(w, { recursive: true, force: true });
console.log("blink.node", fs.statSync(path.join(d, "blink.node")).size, "bytes");
