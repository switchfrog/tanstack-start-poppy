import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const archive = resolve(
  execFileSync("npm", ["pack", "--ignore-scripts", "--silent"], { encoding: "utf8" }).trim(),
);
execFileSync("publint", ["--strict", archive], { stdio: "inherit" });
execFileSync("attw", [archive], { stdio: "inherit" });

const cwd = mkdtempSync(resolve(tmpdir(), "start-consumer-"));
try {
  writeFileSync(resolve(cwd, "package.json"), '{"type":"module","private":true}');
  copyFileSync("scripts/smoke.ts", resolve(cwd, "smoke.ts"));
  const options = { cwd, stdio: "inherit" } as const;
  const core = process.argv[2];
  execFileSync(
    "npm",
    ["install", "--ignore-scripts", "--prefix", cwd, archive, ...(core ? [resolve(core)] : [])],
    options,
  );
  execFileSync(
    "tsc",
    [
      "--noEmit",
      "--target",
      "ES2022",
      "--module",
      "NodeNext",
      "--strict",
      "--exactOptionalPropertyTypes",
      "smoke.ts",
    ],
    options,
  );
  execFileSync(process.execPath, ["smoke.ts"], options);
  const load = createRequire(resolve(cwd, "package.json"));
  const { poppyRoute }: typeof import("tanstack-start-poppy") = load("tanstack-start-poppy");
  const route = poppyRoute({ organization: { name: "Shop", domain: "shop.example" } });
  const request = new Request("https://shop.example/.well-known/poppy.json");
  if (route({ request }).status !== 200) throw new Error("Invalid CommonJS route");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
