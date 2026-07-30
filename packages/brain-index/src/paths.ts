/**
 * Path helpers for vault-relative note ids.
 * Ids always use forward slashes and include the `.md` extension when present.
 */

export function toPosix(p: string): string {
  return p.replaceAll('\\', '/');
}

export function stripMd(p: string): string {
  return p.toLowerCase().endsWith('.md') ? p.slice(0, -3) : p;
}

export function ensureMd(p: string): string {
  return p.toLowerCase().endsWith('.md') ? p : `${p}.md`;
}

export function basenameTitle(filePath: string): string {
  const base = toPosix(filePath).split('/').pop() ?? filePath;
  return stripMd(base);
}
