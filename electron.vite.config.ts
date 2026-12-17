import { defineConfig } from "electron-vite";
import vue from "@vitejs/plugin-vue";
export default defineConfig({
  main: {},
  preload: {
    build: {
      rollupOptions: { output: { format: "cjs", entryFileNames: "index.cjs" } },
    },
  },
  renderer: { publicDir: "public", base: "./", plugins: [vue()] },
});
