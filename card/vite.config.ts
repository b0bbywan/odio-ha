import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    lib: {
      entry: "src/odio-card.ts",
      formats: ["es"],
      fileName: () => "odio-card.js",
    },
    outDir: "../custom_components/odio_remote/frontend",
    emptyOutDir: true,
  },
  test: {
    environment: "happy-dom",
  },
});
