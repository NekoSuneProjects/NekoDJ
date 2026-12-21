import * as esbuild from 'esbuild';
import { options } from './build-options.ts';
import { startServer } from './server.ts';

const ctx = await esbuild.context({ ...options, sourcemap: true });
await ctx.watch(); // rebuilds ui/dist on every change

const { port } = await startServer({ uiDir: 'ui', port: Number(process.env.PORT ?? 5173) });
console.log(`\n  NekoDJ is running at http://localhost:${port}\n  (Chrome or Edge recommended. Ctrl+C to stop.)\n`);
