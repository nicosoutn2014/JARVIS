/**
 * Directory basenames skipped by list/search tools by default.
 * Matching is case-sensitive against the final path segment.
 */
export const DEFAULT_IGNORE_DIRS: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  'build',
  'dist',
  'target',
  '.cache',
  'caches',
  '__pycache__',
  '.next',
  '.turbo',
  '.jarvis',
]);

export function shouldIgnoreDir(
  basename: string,
  ignore: ReadonlySet<string> = DEFAULT_IGNORE_DIRS,
): boolean {
  return ignore.has(basename);
}
