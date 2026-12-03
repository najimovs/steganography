import { defineConfig } from 'vite'
import { viteStaticCopy } from 'vite-plugin-static-copy'

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  plugins: [
    viteStaticCopy({
      targets: ['cmaps', 'standard_fonts', 'iccs', 'wasm'].map(directory => ({
        src: 'node_modules/pdfjs-dist/' + directory,
        dest: 'pdfjs',
      })),
    }),
  ],
})
