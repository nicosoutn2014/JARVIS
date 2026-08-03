import { cpSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(root, '../../../services/core/public/mobile');
const dest = path.resolve(root, '../dist');
mkdirSync(dest, { recursive: true });
if (!existsSync(src)) {
  console.error('Missing core public/mobile shell');
  process.exit(1);
}
cpSync(src, dest, { recursive: true });
console.log(`Copied mobile shell → ${dest}`);
