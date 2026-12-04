// Headless smoke test for the Lumina Drive simulation core.
// Usage: node scripts/smoke.mjs
import * as esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installDomStubs } from "./dom-stub.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const result = await esbuild.build({
  entryPoints: [path.join(root, "scripts/smoke-entry.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  target: "node22",
  logLevel: "silent",
  plugins: [
    {
      name: "three-headless",
      setup(build) {
        build.onResolve({ filter: /^three$/ }, () => ({ path: path.join(root, "scripts/three-stub.mjs") }));
        build.onResolve({ filter: /^three-real$/ }, () => ({
          path: path.join(root, "node_modules/three/build/three.module.js"),
        }));
      },
    },
  ],
});

if (result.errors.length) {
  console.error("BUNDLE FAILED", result.errors);
  process.exit(1);
}

installDomStubs();
const code = result.outputFiles[0].text;
const mod = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const ok = await mod.runSmoke();
process.exit(ok ? 0 : 1);
