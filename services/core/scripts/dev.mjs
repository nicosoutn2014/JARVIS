#!/usr/bin/env node
/**
 * Dev runner: TypeScript compile-watch + node on dist/.
 * Node's --experimental-strip-types cannot resolve NodeNext `.js` imports
 * to `.ts` sources, so we always run the compiled output.
 */
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distMain = path.join(root, 'dist', 'main.js');

/** @type {import('node:child_process').ChildProcess[]} */
const children = [];

function shutDown(code = 0) {
  for (const child of children) {
    if (child.pid && !child.killed) {
      child.kill('SIGTERM');
    }
  }
  process.exit(code);
}

process.on('SIGINT', () => shutDown(0));
process.on('SIGTERM', () => shutDown(0));

const tsc = spawn(
  'pnpm',
  ['exec', 'tsc', '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput'],
  { cwd: root, stdio: 'inherit', shell: false },
);
children.push(tsc);
tsc.on('exit', (code) => {
  if (code !== null && code !== 0) shutDown(code);
});

async function waitForDist(timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await access(distMain);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`Timed out waiting for ${distMain}`);
}

await waitForDist();

const node = spawn(process.execPath, ['--watch', distMain], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
children.push(node);
node.on('exit', (code) => shutDown(code ?? 0));
