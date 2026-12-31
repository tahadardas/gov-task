import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
export default defineConfig({
  build: { outDir: "dist-smoke", rollupOptions: { input: fileURLToPath(new URL("./index.html", import.meta.url)) } }
});
