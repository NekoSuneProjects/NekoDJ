import * as esbuild from 'esbuild';
import { options } from './build-options.ts';

const ctx = await esbuild.context({ ...options, sourcemap: true });
await ctx.watch();
const { port } = await ctx.serve({ servedir: 'ui', port: Number(process.env.PORT ?? 5173) });
console.log(`\n  NekoDJ is running at http://localhost:${port}\n  (Chrome or Edge recommended. Ctrl+C to stop.)\n`);
