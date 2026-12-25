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
    entry: ["src/client/index.ts"],
    outDir: "dist/client",
    tsconfig: "tsconfig.client.json",
    platform: "browser",
    format: ["esm"],
    fixedExtension: false,
    dts: true,
    clean: true,
  },
]);
