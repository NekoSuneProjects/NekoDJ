import type { BuildOptions } from 'esbuild';

export const options: BuildOptions = {
  entryPoints: ['ui/main.ts'],
  bundle: true,
  outdir: 'ui/dist',
  // iife so the built ui/index.html also opens straight from disk
  format: 'iife',
  target: 'es2022',
  logLevel: 'info',
};
