import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 4777-4779 belong to the Hub, Companion and Rehearsal Lab.
const local = { host: "127.0.0.1", port: 4780, strictPort: true };

export default defineConfig({
  plugins: [react()],
  // Relative URLs let the build run from a domain root or any subpath.
  base: "./",
  build: { outDir: "dist", emptyOutDir: true },
  server: local,
  preview: local,
});
