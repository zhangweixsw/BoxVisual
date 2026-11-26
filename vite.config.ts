import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: [
        "**/src-tauri/**",
        "**/.tools/**",
        "**/artifacts/**",
        "**/release/**",
        "**/交付/**",
      ],
    },
  },
  build: {
    rollupOptions: {
      output: { manualChunks: { three: ["three"], pdf: ["jspdf"] } },
    },
  },
  test: { include: ["tests/**/*.test.ts"] },
} as any);
