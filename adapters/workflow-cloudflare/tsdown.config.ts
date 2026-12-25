import { defineConfig } from "tsdown";

export default defineConfig([
  {
    entry: ["src/server/index.ts"],
    outDir: "dist/server",
    format: ["esm"],
    fixedExtension: false,
    dts: true,
    sourcemap: true,
    clean: true,
  },
  {
    entry: ["src/worker/index.ts"],
    outDir: "dist/worker",
    tsconfig: "tsconfig.worker.json",
    platform: "neutral",
    deps: { neverBundle: [/^cloudflare:/] },
    format: ["esm"],
    fixedExtension: false,
    dts: true,
    clean: true,
  },
]);
