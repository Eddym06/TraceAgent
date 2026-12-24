import { defineConfig } from 'tsdown'

/** `pipeline` is a named entry so the module loaded on demand has a fixed, published file name. */
export default defineConfig({
  entry: ['lib/types/index.js', 'lib/types/pipeline.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})
