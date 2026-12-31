import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

// aiohttp serves a .gz sibling to clients that accept it
const gzipSibling = (): Plugin => ({
  name: "gzip-sibling",
  writeBundle({ dir }, bundle) {
    for (const fileName of Object.keys(bundle)) {
      const path = join(dir!, fileName);
      writeFileSync(`${path}.gz`, gzipSync(readFileSync(path), { level: 9 }));
    }
  },
});

export default defineConfig({
  plugins: [gzipSibling()],
  build: {
    lib: {
      entry: "src/odio-card.ts",
      formats: ["es"],
      fileName: () => "odio-card.js",
    },
    outDir: "../custom_components/odio_remote/frontend",
    emptyOutDir: true,
    // build.minify keeps whitespace in ES library builds
    rolldownOptions: { output: { minify: true } },
  },
  test: {
    environment: "happy-dom",
  },
});
