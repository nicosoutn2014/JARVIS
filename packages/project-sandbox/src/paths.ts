import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { SandboxError } from './errors.js';

const NUL = '\0';

function rejectInvalidRawPath(raw: string): void {
  if (raw.length === 0) {
    throw new SandboxError('invalid', 'Path must not be empty');
  }
  if (raw.includes(NUL)) {
    throw new SandboxError('invalid', 'Path must not contain NUL bytes');
  }
}

/**
 * True when `candidate` is exactly `root` or a descendant of `root`.
 * Both arguments must already be absolute canonical paths (no `..`, symlinks resolved).
 */
export function isContained(root: string, candidate: string): boolean {
  if (candidate === root) return true;
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return candidate.startsWith(prefix);
}

/**
 * Assert that an absolute canonical path lies inside the project root.
 */
export function assertContained(root: string, absoluteCanonical: string): void {
  if (!path.isAbsolute(root) || !path.isAbsolute(absoluteCanonical)) {
    throw new SandboxError('invalid', 'Containment check requires absolute paths');
  }
  if (!isContained(root, absoluteCanonical)) {
    throw new SandboxError('escape', 'Path escapes the project root');
  }
}

/**
 * Resolve a user-supplied project root to an absolute canonical directory path.
 */
export async function canonicalizeRoot(userPath: string): Promise<string> {
  rejectInvalidRawPath(userPath);
  const absolute = path.resolve(userPath);
  let canonical: string;
  try {
    canonical = await realpath(absolute);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new SandboxError('not_found', 'Project root does not exist');
    }
    throw new SandboxError('invalid', 'Unable to resolve project root');
  }

  let info;
  try {
    info = await stat(canonical);
  } catch {
    throw new SandboxError('not_found', 'Project root does not exist');
  }
  if (!info.isDirectory()) {
    throw new SandboxError('not_a_directory', 'Project root must be a directory');
  }
  return canonical;
}

/**
 * Resolve a project-relative path (or `.`) to an absolute canonical path that
 * is guaranteed to lie inside `root`. Absolute paths outside the root, `..`
 * traversal, and symlink escapes all fail with `SandboxError` code `escape`
 * (or `not_found` / `invalid` as appropriate).
 *
 * `root` must already be canonical (from `canonicalizeRoot`).
 */
export async function resolveContainedPath(
  root: string,
  relativeOrNested: string,
): Promise<string> {
  rejectInvalidRawPath(relativeOrNested);
  if (!path.isAbsolute(root)) {
    throw new SandboxError('invalid', 'Project root must be absolute');
  }

  // Absolute inputs are only allowed when they already point inside the root
  // after canonicalization — never as a way to reach the rest of the disk.
  const joined = path.isAbsolute(relativeOrNested)
    ? path.normalize(relativeOrNested)
    : path.resolve(root, relativeOrNested);

  // Fast reject before touching the filesystem when the normalized path
  // already escapes (covers `../` without needing a symlink). Symlinks that
  // live inside the root but resolve outside are caught after realpath.
  if (!isContained(root, joined)) {
    throw new SandboxError('escape', 'Path escapes the project root');
  }

  let canonical: string;
  try {
    canonical = await realpath(joined);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      // Distinguishing "missing inside root" vs "escape via broken link":
      // walk parents with realpath until one exists, then check containment
      // of the would-be path.
      await assertLexicalContainment(root, joined);
      throw new SandboxError('not_found', 'Path does not exist inside the project');
    }
    if (code === 'ELOOP') {
      throw new SandboxError('invalid', 'Symlink loop while resolving path');
    }
    throw new SandboxError('invalid', 'Unable to resolve path');
  }

  assertContained(root, canonical);
  return canonical;
}

/**
 * For missing paths: ensure every existing ancestor of `joined` is inside
 * `root`, and the lexical target is under `root`.
 */
export async function assertLexicalContainment(root: string, joined: string): Promise<void> {
  if (!isContained(root, joined) && joined !== root) {
    throw new SandboxError('escape', 'Path escapes the project root');
  }

  let current = joined;
  while (current !== root && current !== path.dirname(current)) {
    const parent = path.dirname(current);
    try {
      const parentReal = await realpath(parent);
      assertContained(root, parentReal);
      return;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        current = parent;
        continue;
      }
      throw new SandboxError('invalid', 'Unable to resolve path ancestors');
    }
  }
}

/**
 * Resolve a path that may not exist yet but must stay inside `root`.
 * Used before `mkdir` / create-file so missing parents can be created safely.
 * Returns an absolute path (realpath when the node exists, lexical otherwise).
 */
export async function resolveCreatableContainedPath(
  root: string,
  relativeOrNested: string,
): Promise<string> {
  rejectInvalidRawPath(relativeOrNested);
  if (!path.isAbsolute(root)) {
    throw new SandboxError('invalid', 'Project root must be absolute');
  }

  const joined = path.isAbsolute(relativeOrNested)
    ? path.normalize(relativeOrNested)
    : path.resolve(root, relativeOrNested);

  if (!isContained(root, joined)) {
    throw new SandboxError('escape', 'Path escapes the project root');
  }

  try {
    const canonical = await realpath(joined);
    assertContained(root, canonical);
    return canonical;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      await assertLexicalContainment(root, joined);
      return joined;
    }
    if (code === 'ELOOP') {
      throw new SandboxError('invalid', 'Symlink loop while resolving path');
    }
    throw new SandboxError('invalid', 'Unable to resolve path');
  }
}

/**
 * Like `resolveContainedPath`, but also verifies the result is a regular file
 * (not a directory). Symlinks to files inside the root are allowed after realpath.
 */
export async function resolveContainedFile(
  root: string,
  relativeOrNested: string,
): Promise<string> {
  const canonical = await resolveContainedPath(root, relativeOrNested);
  // After realpath, symlinks are resolved; check the final node.
  const finalInfo = await stat(canonical);
  if (!finalInfo.isFile()) {
    throw new SandboxError('not_a_file', 'Path is not a file');
  }
  return canonical;
}

/**
 * Resolve a path that must be a directory inside the root.
 */
export async function resolveContainedDirectory(
  root: string,
  relativeOrNested: string,
): Promise<string> {
  const canonical = await resolveContainedPath(root, relativeOrNested);
  const info = await stat(canonical);
  if (!info.isDirectory()) {
    throw new SandboxError('not_a_directory', 'Path is not a directory');
  }
  return canonical;
}

/**
 * Relativize a canonical absolute path to the project root for tool output.
 */
export function toProjectRelative(root: string, absoluteCanonical: string): string {
  assertContained(root, absoluteCanonical);
  if (absoluteCanonical === root) return '.';
  return path.relative(root, absoluteCanonical);
}
