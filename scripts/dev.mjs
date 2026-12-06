import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const vitePackage = createRequire(join(root, 'client/package.json')).resolve('vite/package.json');
const vite = join(dirname(vitePackage), 'bin/vite.js');
const target = ['-p', 'server/tsconfig.json'];
const env = { ...process.env, PORT: '3000' };
const options = { cwd: root, env, stdio: 'inherit' };

const initialBuild = spawnSync(process.execPath, [compiler, ...target], options);
if (initialBuild.error) throw initialBuild.error;
if (initialBuild.status !== 0) process.exit(initialBuild.status ?? 1);

const children = [
  spawn(process.execPath, [vite], { ...options, cwd: join(root, 'client') }),
  spawn(process.execPath, [compiler, ...target, '--watch', '--preserveWatchOutput'], options),
  spawn(process.execPath, ['--watch', 'server/dist/server/src/index.js'], options),
];

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  children.forEach(child => { if (child.exitCode === null) child.kill(); });
}

for (const child of children) {
  child.once('exit', code => stop(code ?? 1));
  child.once('error', error => { console.error(error); stop(1); });
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
