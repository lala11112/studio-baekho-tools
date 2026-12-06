import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const cwdUrl = new URL('../Apps/AutoEnemyMaker/', import.meta.url);
const cwd = fileURLToPath(cwdUrl);
// Clear the old output first: vite's own emptyOutDir uses fs.rmSync, which crashes Node 24 on
// Windows when the checkout path has non-ASCII characters (e.g. 백호툴). The async rm is safe.
await rm(fileURLToPath(new URL('dist/', cwdUrl)), { recursive: true, force: true });
for (const args of [
  [require.resolve('typescript/bin/tsc'), '--noEmit'],
  [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)), 'build'],
  ['scripts/build-electron.mjs'],
]) {
  const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Enemy Forge build failed (${result.status ?? result.signal})`);
}
