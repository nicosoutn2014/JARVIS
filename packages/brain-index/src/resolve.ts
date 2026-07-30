import { ensureMd, stripMd, toPosix } from './paths.js';

export interface NoteIdentity {
  id: string;
  path: string;
  title: string;
  aliases: string[];
}

export interface ResolveResult {
  /** Matched note id, or null if unresolved. */
  targetId: string | null;
  broken: boolean;
  ambiguous: boolean;
  candidates: string[];
}

/**
 * Resolve a wikilink / relative markdown target against the vault index.
 *
 * Order (first unique hit wins; multiple hits at the same tier → ambiguous):
 * 1. Exact path (with or without `.md`), including path-relative from source dir
 * 2. Case-insensitive path
 * 3. Exact title
 * 4. Case-insensitive title
 * 5. Exact alias
 * 6. Case-insensitive alias
 * 7. Basename (filename without extension), case-insensitive
 *
 * See docs/architecture/wikilink-resolution.md.
 */
export function resolveLinkTarget(
  target: string,
  sourcePath: string,
  notes: readonly NoteIdentity[],
): ResolveResult {
  const raw = toPosix(target.trim());
  if (raw === '') {
    return { targetId: null, broken: true, ambiguous: false, candidates: [] };
  }

  const byId = new Map(notes.map((n) => [n.id, n]));
  const sourceDir = sourcePath.includes('/')
    ? sourcePath.slice(0, sourcePath.lastIndexOf('/'))
    : '';

  const pathCandidates = expandPathCandidates(raw, sourceDir);
  const pathHits: NoteIdentity[] = [];
  for (const cand of pathCandidates) {
    const hit = byId.get(cand) ?? byId.get(ensureMd(cand));
    if (hit && !pathHits.some((h) => h.id === hit.id)) pathHits.push(hit);
  }

  // Bare names like [[Ambiguous]] must not silently prefer Root/Ambiguous.md when
  // another folder has the same basename — that is an ambiguous title/path case.
  const bareName = !raw.includes('/') && !raw.toLowerCase().endsWith('.md');
  if (bareName) {
    const base = stripMd(raw).toLowerCase();
    const basenameHits = notes.filter((n) => {
      const name = stripMd(n.path.split('/').pop() ?? n.path).toLowerCase();
      return name === base;
    });
    if (basenameHits.length > 1) {
      return {
        targetId: null,
        broken: true,
        ambiguous: true,
        candidates: basenameHits.map((n) => n.id),
      };
    }
  }

  if (pathHits.length === 1) {
    return {
      targetId: pathHits[0]!.id,
      broken: false,
      ambiguous: false,
      candidates: [pathHits[0]!.id],
    };
  }
  if (pathHits.length > 1) {
    return {
      targetId: null,
      broken: true,
      ambiguous: true,
      candidates: pathHits.map((n) => n.id),
    };
  }

  const ciPath = matchCaseInsensitivePath(pathCandidates, notes);
  if (ciPath.length === 1) {
    return {
      targetId: ciPath[0]!.id,
      broken: false,
      ambiguous: false,
      candidates: [ciPath[0]!.id],
    };
  }
  if (ciPath.length > 1) {
    return {
      targetId: null,
      broken: true,
      ambiguous: true,
      candidates: ciPath.map((n) => n.id),
    };
  }

  const titleExact = notes.filter((n) => n.title === raw);
  if (titleExact.length === 1) {
    return {
      targetId: titleExact[0]!.id,
      broken: false,
      ambiguous: false,
      candidates: [titleExact[0]!.id],
    };
  }
  if (titleExact.length > 1) {
    return {
      targetId: null,
      broken: true,
      ambiguous: true,
      candidates: titleExact.map((n) => n.id),
    };
  }

  const titleCi = notes.filter((n) => n.title.toLowerCase() === raw.toLowerCase());
  if (titleCi.length === 1) {
    return {
      targetId: titleCi[0]!.id,
      broken: false,
      ambiguous: false,
      candidates: [titleCi[0]!.id],
    };
  }
  if (titleCi.length > 1) {
    return {
      targetId: null,
      broken: true,
      ambiguous: true,
      candidates: titleCi.map((n) => n.id),
    };
  }

  const aliasExact = notes.filter((n) => n.aliases.includes(raw));
  if (aliasExact.length === 1) {
    return {
      targetId: aliasExact[0]!.id,
      broken: false,
      ambiguous: false,
      candidates: [aliasExact[0]!.id],
    };
  }
  if (aliasExact.length > 1) {
    return {
      targetId: null,
      broken: true,
      ambiguous: true,
      candidates: aliasExact.map((n) => n.id),
    };
  }

  const aliasCi = notes.filter((n) => n.aliases.some((a) => a.toLowerCase() === raw.toLowerCase()));
  if (aliasCi.length === 1) {
    return {
      targetId: aliasCi[0]!.id,
      broken: false,
      ambiguous: false,
      candidates: [aliasCi[0]!.id],
    };
  }
  if (aliasCi.length > 1) {
    return {
      targetId: null,
      broken: true,
      ambiguous: true,
      candidates: aliasCi.map((n) => n.id),
    };
  }

  const base = stripMd(raw.split('/').pop() ?? raw).toLowerCase();
  const basenameHits = notes.filter((n) => {
    const name = stripMd(n.path.split('/').pop() ?? n.path).toLowerCase();
    return name === base;
  });
  if (basenameHits.length === 1) {
    return {
      targetId: basenameHits[0]!.id,
      broken: false,
      ambiguous: false,
      candidates: [basenameHits[0]!.id],
    };
  }
  if (basenameHits.length > 1) {
    return {
      targetId: null,
      broken: true,
      ambiguous: true,
      candidates: basenameHits.map((n) => n.id),
    };
  }

  return { targetId: null, broken: true, ambiguous: false, candidates: [] };
}

function expandPathCandidates(raw: string, sourceDir: string): string[] {
  const cleaned = raw.replace(/^\.\//, '');
  const out = new Set<string>();
  const add = (p: string): void => {
    const posix = toPosix(p).replace(/^\/+/, '');
    if (posix === '') return;
    out.add(posix);
    out.add(ensureMd(posix));
    out.add(stripMd(posix));
  };
  add(cleaned);
  if (sourceDir !== '' && !cleaned.startsWith('/')) {
    add(toPosix(`${sourceDir}/${cleaned}`));
  }
  // Normalize .. segments lightly for relative markdown links
  for (const p of [...out]) {
    out.add(normalizeRelative(p));
  }
  return [...out];
}

function normalizeRelative(p: string): string {
  const parts: string[] = [];
  for (const seg of toPosix(p).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return parts.join('/');
}

function matchCaseInsensitivePath(
  candidates: string[],
  notes: readonly NoteIdentity[],
): NoteIdentity[] {
  const lowered = new Set(candidates.map((c) => c.toLowerCase()));
  return notes.filter(
    (n) =>
      lowered.has(n.path.toLowerCase()) ||
      lowered.has(stripMd(n.path).toLowerCase()) ||
      lowered.has(ensureMd(n.path).toLowerCase()),
  );
}
