import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // jsmediatags' "browser" field points at a file that is not published; use the CJS build instead.
      jsmediatags: "jsmediatags/build2/jsmediatags.js",
      // jsmediatags references React Native / Node readers it never uses in the browser; stub them so dep prebundling succeeds.
      "react-native-fs": fileURLToPath(new URL("./src/lib/native-stub.ts", import.meta.url)),
    },
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  server: {
    host: "127.0.0.1",
  },
});
