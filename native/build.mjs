import {execSync} from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
const d = path.dirname(fileURLToPath(import.meta.url)),
      v = ["C:/Program Files/Microsoft Visual Studio", "C:/Program Files (x86)/Microsoft Visual Studio"]
              .flatMap(
                  (b) => fs.existsSync(b) ?
                      fs.readdirSync(b).flatMap(
                          (y) => ["BuildTools", "Community", "Professional", "Enterprise"].map((e) => `${b}/${y}/${e}/VC/Auxiliary/Build/vcvars64.bat`)) :
                      [])
              .filter((f) => fs.existsSync(f))
              .pop();
for (const n of process.argv.slice(2)) {
  const node = n.endsWith(".node"), b = n.replace(/\.\w+$/, "");
  execSync(
      `"${path.win32.normalize(v)}" >nul && cl /nologo ${node ? "/LD" : ""} /O2 /arch:AVX2 /std:c++20 /EHsc /W2 ${b}.cpp /Fe:${n} /Fo:${b}.obj`,
      { cwd: d, stdio: "inherit", shell: "cmd.exe" });
  for (const e of ["obj", "lib", "exp"]) fs.rmSync(path.join(d, b + "." + e), { force: true });
}
