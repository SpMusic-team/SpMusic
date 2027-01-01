import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      // Keep plugin profiling available with vite build --debug.
      checks: { pluginTimings: Boolean(process.env.DEBUG) },
      output: {
        codeSplitting: {
          // Higher-priority groups claim shared dependencies first. Keep the
          // runtime below the UI and feature layers to avoid chunk cycles.
          groups: [
            { name: 'react-runtime', priority: 30, test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'ui', priority: 20, test: /node_modules[\\/](@base-ui|@floating-ui)[\\/]/ },
            { name: 'motion', priority: 10, test: /node_modules[\\/](framer-motion|motion[^\\/]*)[\\/]/ },
            {
              name: 'player-model',
              priority: 6,
              test: /src[\\/]features[\\/]player[\\/]model[\\/]/,
              minShareCount: 2,
            },
            {
              name: 'player-core',
              priority: 5,
              test: /src[\\/]features[\\/]player[\\/](hooks|services)[\\/]/,
              minShareCount: 2,
              maxSize: 450_000,
            },
            { name: 'settings', priority: 4, test: /[\\/]PlayerSettings\.tsx$/ },
            {
              name: 'library',
              test: /[\\/](PlaylistPanel|PlaylistLibraryPanel|AlbumLibraryPanel|SearchPanel)\.tsx$/,
            },
          ],
        },
      },
      input: {
        app: path.resolve(__dirname, './index.html'),
        demoPlayer: path.resolve(__dirname, './demo-player.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      // Exclude stale dependencies, scratch files, and Rust build output.
      // Watching target/debug while Cargo links app_lib.dll can make chokidar
      // throw EBUSY and stop the dev server mid-session.
      ignored: ['**/node_modules_old/**', '**/tmp-cover-explore/**', '**/src-tauri/target/**', '**/.local-handoff/**', '**/.rea-analysis/**'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
