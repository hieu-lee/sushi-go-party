import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/three/')) return 'vendor-three';
          if (id.includes('/node_modules/socket.io-client/') || id.includes('/node_modules/engine.io-client/')) {
            return 'vendor-net';
          }
          if (id.includes('/src/client/scene/food/')) return 'scene-food';
          if (id.includes('/src/client/scene/restaurant/')) return 'scene-restaurant';
          return undefined;
        },
      },
    },
  },
});
