import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const server = process.env.INKHIVE_SERVER ?? 'http://localhost:8080'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3090,
    strictPort: true,
    proxy: {
      '/api': { target: server },
      '/collab': { target: server, ws: true },
    },
  },
  build: {
    // The largest part is the editor itself, loaded after the login.
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'highlight', test: /node_modules\/(highlight\.js|lowlight)/ },
            { name: 'collab', test: /node_modules\/(yjs|lib0|y-protocols|@hocuspocus)/ },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
})
