/**
 * Soft-normalize Mermaid source from LLMs before render.
 * Does not invent edges — only strips fences and quotes subgraph titles
 * that commonly break the parser.
 */

export function stripMermaidFences(source: string): string {
  let s = source.trim();
  // Full fence wrap
  const fenced = s.match(/^```(?:mermaid)?\s*\n([\s\S]*?)\n```$/i);
  if (fenced?.[1]) return fenced[1].trim();
  // Leading / trailing fence lines
  s = s.replace(/^```(?:mermaid)?\s*\n/i, '').replace(/\n```\s*$/i, '');
  return s.trim();
}

/**
 * `subgraph id[Title with spaces]` → `subgraph id["Title with spaces"]`
 * when the title is unquoted and contains spaces or punctuation.
 */
export function quoteSubgraphTitles(source: string): string {
  return source.replace(
    /^(\s*subgraph\s+)([A-Za-z][\w-]*)\[([^\]\n"]+)\](\s*)$/gm,
    (full, prefix: string, id: string, title: string, suffix: string) => {
      const t = title.trim();
      if (t.startsWith('"') || t.startsWith("'")) return full;
      if (!/[\s:.,()/]/.test(t)) return full;
      return `${prefix}${id}["${t.replace(/"/g, "'")}"]${suffix}`;
    },
  );
}

/** Replace curly quotes that break Mermaid string tokens. */
export function normalizeQuotes(source: string): string {
  return source
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");
}

export function sanitizeMermaidSource(source: string): string {
  return quoteSubgraphTitles(normalizeQuotes(stripMermaidFences(source)));
}
