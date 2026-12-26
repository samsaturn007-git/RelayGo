import { defineConfig } from 'vite'

export default defineConfig({
  root: 'web',
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    rolldownOptions: {
      onLog(level, log, output) {
        // This is a client-only bundle. Lucide's React Server Components
        // boundary has no effect here.
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.id?.includes('/lucide-react/')) return
        output(level, log)
      },
    },
  },
})
