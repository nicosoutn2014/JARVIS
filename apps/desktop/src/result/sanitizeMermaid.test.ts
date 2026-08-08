import { describe, expect, it } from 'vitest';
import {
  quoteSubgraphTitles,
  sanitizeMermaidSource,
  stripMermaidFences,
} from './sanitizeMermaid.js';

describe('sanitizeMermaidSource', () => {
  it('strips mermaid fences', () => {
    expect(stripMermaidFences('```mermaid\nflowchart TD\n  A-->B\n```')).toBe(
      'flowchart TD\n  A-->B',
    );
  });

  it('quotes subgraph titles with spaces', () => {
    expect(quoteSubgraphTitles('subgraph APP[App Consumer]\n  A\nend')).toContain(
      'subgraph APP["App Consumer"]',
    );
  });

  it('applies all normalizations', () => {
    const out = sanitizeMermaidSource(
      '```mermaid\nflowchart TB\nsubgraph APP[App Consumer]\n  Home["Hi"]\nend\n```',
    );
    expect(out).not.toContain('```');
    expect(out).toContain('subgraph APP["App Consumer"]');
  });
});
