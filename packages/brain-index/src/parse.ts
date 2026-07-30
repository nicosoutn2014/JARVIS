import type { BrainEdgeType } from '@jarvis/contracts';
import { basenameTitle, toPosix } from './paths.js';

export interface ParsedLink {
  raw: string;
  /** Note target before #heading / ^block / |alias. */
  target: string;
  heading?: string;
  alias?: string;
  type: BrainEdgeType;
}

export interface ParsedNote {
  path: string;
  title: string;
  aliases: string[];
  tags: string[];
  headings: string[];
  links: ParsedLink[];
  /** Body text after frontmatter, for FTS (not mutated on disk). */
  bodyText: string;
  frontmatter: Record<string, unknown>;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/gm;
const TAG_RE = /(^|\s)#([A-Za-z0-9/_-]+)/g;
const WIKILINK_RE = /(!)?\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g;
const MD_LINK_RE = /!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/**
 * Parse one Markdown note in memory. Never writes to disk.
 */
export function parseMarkdownNote(relativePath: string, raw: string): ParsedNote {
  const path = toPosix(relativePath);
  const fm = extractFrontmatter(raw);
  const body = fm.body;
  const title = stringField(fm.data, 'title') ?? firstHeading(body) ?? basenameTitle(path);

  const aliases = stringArrayField(fm.data, 'aliases') ?? stringArrayField(fm.data, 'alias') ?? [];
  const fmTags = stringArrayField(fm.data, 'tags') ?? stringArrayField(fm.data, 'tag') ?? [];
  const inlineTags = extractInlineTags(body);
  const tags = unique([...fmTags, ...inlineTags]);
  const headings = extractHeadings(body);
  const links = [...extractWikilinks(body), ...extractMarkdownLinks(body)];

  return {
    path,
    title,
    aliases,
    tags,
    headings,
    links,
    bodyText: body,
    frontmatter: fm.data,
  };
}

function extractFrontmatter(raw: string): { data: Record<string, unknown>; body: string } {
  const match = FRONTMATTER_RE.exec(raw);
  if (!match) return { data: {}, body: raw };
  const yaml = match[1] ?? '';
  return { data: parseSimpleYaml(yaml), body: raw.slice(match[0].length) };
}

/**
 * Minimal YAML subset for Obsidian frontmatter: `key: value`, `key: [a, b]`,
 * and simple nested lists under `tags:` / `aliases:`. Enough for vault fixtures
 * without pulling a YAML dependency into the indexer.
 */
export function parseSimpleYaml(yaml: string): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  const lines = yaml.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      i += 1;
      continue;
    }
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) {
      i += 1;
      continue;
    }
    const key = m[1]!;
    const rest = m[2]!.trim();
    if (rest === '' || rest === '|' || rest === '>') {
      const items: string[] = [];
      i += 1;
      while (i < lines.length) {
        const next = lines[i] ?? '';
        const list = /^\s*-\s+(.+)$/.exec(next);
        if (!list) break;
        items.push(unquote(list[1]!.trim()));
        i += 1;
      }
      data[key] = items;
      continue;
    }
    if (rest.startsWith('[') && rest.endsWith(']')) {
      data[key] = rest
        .slice(1, -1)
        .split(',')
        .map((s) => unquote(s.trim()))
        .filter((s) => s !== '');
    } else {
      data[key] = coerceScalar(unquote(rest));
    }
    i += 1;
  }
  return data;
}

function coerceScalar(v: string): string | number | boolean {
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

function unquote(s: string): string {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const v = data[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

function stringArrayField(data: Record<string, unknown>, key: string): string[] | undefined {
  const v = data[key];
  if (Array.isArray(v)) {
    return v
      .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
      .map((x) => x.trim());
  }
  if (typeof v === 'string' && v.trim() !== '') return [v.trim()];
  return undefined;
}

function firstHeading(body: string): string | undefined {
  const m = /^#\s+(.+?)\s*$/m.exec(body);
  return m?.[1]?.trim();
}

function extractHeadings(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(HEADING_RE)) {
    const text = (m[2] ?? '').trim();
    if (text) out.push(text);
  }
  return out;
}

function extractInlineTags(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(TAG_RE)) {
    const tag = m[2];
    if (tag) out.push(tag);
  }
  return out;
}

function extractWikilinks(body: string): ParsedLink[] {
  const out: ParsedLink[] = [];
  for (const m of body.matchAll(WIKILINK_RE)) {
    const embed = m[1] === '!';
    const target = (m[2] ?? '').trim();
    if (target === '') continue;
    const heading = m[3]?.trim();
    const alias = m[4]?.trim();
    out.push({
      raw: m[0] ?? target,
      target,
      ...(heading !== undefined && heading !== '' ? { heading } : {}),
      ...(alias !== undefined && alias !== '' ? { alias } : {}),
      type: embed ? 'embed' : 'wikilink',
    });
  }
  return out;
}

function extractMarkdownLinks(body: string): ParsedLink[] {
  const out: ParsedLink[] = [];
  for (const m of body.matchAll(MD_LINK_RE)) {
    const href = (m[2] ?? '').trim();
    if (href === '' || /^(https?:|mailto:|\/)/i.test(href)) continue;
    if (href.startsWith('#')) continue;
    const cleaned = decodeURIComponent(href.split('?')[0] ?? href);
    const hashIdx = cleaned.indexOf('#');
    const pathPart = hashIdx === -1 ? cleaned : cleaned.slice(0, hashIdx);
    const heading = hashIdx === -1 ? undefined : cleaned.slice(hashIdx + 1);
    if (!/\.md$/i.test(pathPart) && pathPart.includes('.')) continue;
    out.push({
      raw: m[0] ?? href,
      target: pathPart,
      ...(heading !== undefined && heading !== '' ? { heading } : {}),
      type: 'markdown',
    });
  }
  return out;
}

function unique(items: string[]): string[] {
  return [...new Set(items)];
}
