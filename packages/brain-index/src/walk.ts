import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { shouldIgnoreDir } from '@jarvis/project-sandbox';
import { toPosix } from './paths.js';

export interface VaultFile {
  /** Path relative to the brain root (POSIX, includes .md). */
  relativePath: string;
  absolutePath: string;
  mtimeMs: number;
  size: number;
  contentHash: string;
  content: string;
}

/**
 * Walk a brain vault for Markdown notes. Skips `.obsidian` and sandbox ignore dirs.
 * Read-only: never writes.
 */
export async function walkVaultMarkdown(
  brainRoot: string,
  options: { signal?: AbortSignal; maxFiles?: number } = {},
): Promise<VaultFile[]> {
  const maxFiles = options.maxFiles ?? 10_000;
  const out: VaultFile[] = [];
  const rootReal = await realpath(brainRoot);
  const queue = [rootReal];

  while (queue.length > 0 && out.length < maxFiles) {
    if (options.signal?.aborted) throw new Error('cancelled');
    const dir = queue.shift()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (options.signal?.aborted) throw new Error('cancelled');
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (shouldIgnoreDir(ent.name) || ent.name === '.obsidian') continue;
        queue.push(abs);
        continue;
      }
      if (ent.isSymbolicLink()) {
        try {
          const target = await realpath(abs);
          if (!target.startsWith(rootReal + path.sep) && target !== rootReal) continue;
          const st = await stat(target);
          if (st.isDirectory()) queue.push(target);
          else if (st.isFile() && target.toLowerCase().endsWith('.md')) {
            out.push(await readVaultFile(rootReal, target, st));
          }
        } catch {
          continue;
        }
        continue;
      }
      if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
        const st = await stat(abs);
        out.push(await readVaultFile(rootReal, abs, st));
      }
    }
  }
  return out;
}

async function readVaultFile(
  rootReal: string,
  abs: string,
  st: { mtimeMs: number; size: number },
): Promise<VaultFile> {
  const content = await readFile(abs, 'utf8');
  const relativePath = toPosix(path.relative(rootReal, abs));
  const contentHash = createHash('sha256').update(content).digest('hex');
  return {
    relativePath,
    absolutePath: abs,
    mtimeMs: Math.trunc(st.mtimeMs),
    size: st.size,
    contentHash,
    content,
  };
}
