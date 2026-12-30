import console from "node:console";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const polyfill = path.join(__dirname, "k6-polyfill.mjs");

const BUNDLES = [
  {
    entry: path.join(__dirname, "k6-phase1-smoke.src.mjs"),
    outfile: path.join(__dirname, "k6-phase1-smoke.js"),
    banner:
      "// Generated from k6-phase1-smoke.src.mjs + k6-polyfill.mjs via build-k6-bundle.mjs — do not edit directly.",
  },
  {
    entry: path.join(__dirname, "k6-phase2-smoke.src.mjs"),
    outfile: path.join(__dirname, "k6-phase2-smoke.js"),
    banner:
      "// Generated from k6-phase2-smoke.src.mjs + k6-polyfill.mjs via build-k6-bundle.mjs — do not edit directly.",
  },
];

async function main() {
  for (const b of BUNDLES) {
    await esbuild.build({
      entryPoints: [b.entry],
      inject: [polyfill],
      bundle: true,
      format: "esm",
      platform: "neutral",
      target: "es2020",
      outfile: b.outfile,
      external: ["k6", "k6/*"],
      banner: { js: b.banner },
      logLevel: "info",
    });
    console.log(`[k6-bundle] Built ${path.relative(process.cwd(), b.outfile)}`);
  }
}

void main().catch((err) => {
  console.error("[k6-bundle] Build failed:", err);
  process.exit(1);
});
