/// <reference types="vitest/config" />
import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("OrbitControls")) {
              return "three-controls";
            }

            if (id.includes("/three/")) {
              return "three-vendor";
            }

            return "vendor";
          }

          if (id.includes("/src/render/scenes/BattleScene.ts")) {
            return "render-battle-scene";
          }

          if (id.includes("/src/render/scenes/SectorScene.ts")) {
            return "render-sector-scene";
          }

          if (id.includes("/src/render/scenes/SystemScene.ts")) {
            return "render-system-scene";
          }

          if (id.includes("/src/render/")) {
            return "render-support";
          }

          if (id.includes("/src/core/")) {
            return "core";
          }
        },
      },
    },
  },
  worker: {
    format: "es",
  },
  test: {
    environment: "node",
    include: ["src/tests/**/*.test.ts"],
  },
});
