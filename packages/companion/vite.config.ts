import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 4778,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://localhost:4777",
        changeOrigin: true,
      },
      "/ws": {
        target: "http://localhost:4777",
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
