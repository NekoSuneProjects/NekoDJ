import * as esbuild from 'esbuild';
import { options } from './build-options.ts';

await esbuild.build({ ...options, minify: true, sourcemap: true });
console.log('Built ui/dist. Open ui/index.html in Chrome or Edge.');
