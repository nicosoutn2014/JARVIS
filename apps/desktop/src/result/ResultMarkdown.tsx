import type { JSX, ReactNode } from 'react';

/**
 * Richer markdown for the Result dock (headers, fences, tables).
 * Chat bubbles stay on the lighter ChatMarkdown.
 */

const LIST_ITEM = /^\s*(?:[-*+•‣∙]|\d+\.)\s+(.*)$/;
const HEADING = /^(#{1,3})\s+(.+)$/;
const FENCE = /^```([\w-]*)\s*$/;
const TABLE_ROW = /^\s*\|(.+)\|\s*$/;
const TABLE_SEP = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const codeParts = text.split(/(`[^`]+`)/g);
  codeParts.forEach((part, i) => {
    const key = `${keyPrefix}-c${String(i)}`;
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      nodes.push(
        <code key={key} className="result-md-code">
          {part.slice(1, -1)}
        </code>,
      );
      return;
    }
    const boldParts = part.split(/(\*\*[^*]+\*\*)/g);
    boldParts.forEach((bp, j) => {
      const bKey = `${key}-b${String(j)}`;
      if (bp.startsWith('**') && bp.endsWith('**') && bp.length >= 4) {
        nodes.push(<strong key={bKey}>{bp.slice(2, -2)}</strong>);
      } else if (bp !== '') {
        nodes.push(<span key={bKey}>{bp}</span>);
      }
    });
  });
  return nodes;
}

function splitTableCells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split('|').map((c) => c.trim());
}

type Block =
  | { type: 'p'; lines: string[] }
  | { type: 'h'; level: 1 | 2 | 3; text: string }
  | { type: 'ul' | 'ol'; items: string[] }
  | { type: 'code'; lang: string; lines: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] };

function parseBlocks(content: string): Block[] {
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { type: 'ul' | 'ol'; items: string[] } | null = null;
  let fence: { lang: string; lines: string[] } | null = null;
  let table: { headers: string[]; rows: string[][] } | null = null;

  const flushPara = (): void => {
    if (para.length === 0) return;
    blocks.push({ type: 'p', lines: para });
    para = [];
  };
  const flushList = (): void => {
    if (!list) return;
    blocks.push(list);
    list = null;
  };
  const flushTable = (): void => {
    if (!table) return;
    blocks.push({ type: 'table', headers: table.headers, rows: table.rows });
    table = null;
  };

  for (const raw of lines) {
    if (fence) {
      if (FENCE.test(raw.trim())) {
        blocks.push({ type: 'code', lang: fence.lang, lines: fence.lines });
        fence = null;
      } else {
        fence.lines.push(raw);
      }
      continue;
    }

    const fenceOpen = raw.trim().match(FENCE);
    if (fenceOpen) {
      flushPara();
      flushList();
      flushTable();
      fence = { lang: fenceOpen[1] ?? '', lines: [] };
      continue;
    }

    const heading = raw.match(HEADING);
    if (heading) {
      flushPara();
      flushList();
      flushTable();
      const level = Math.min(3, heading[1]!.length) as 1 | 2 | 3;
      blocks.push({ type: 'h', level, text: heading[2]!.trim() });
      continue;
    }

    if (TABLE_ROW.test(raw) && !TABLE_SEP.test(raw)) {
      const cells = splitTableCells(raw);
      if (!table) {
        flushPara();
        flushList();
        table = { headers: cells, rows: [] };
      } else {
        table.rows.push(cells);
      }
      continue;
    }
    if (table && TABLE_SEP.test(raw)) {
      continue;
    }
    if (table) {
      flushTable();
    }

    const listMatch = raw.match(LIST_ITEM);
    if (listMatch) {
      flushPara();
      const ordered = /^\s*\d+\.\s+/.test(raw);
      const type = ordered ? 'ol' : 'ul';
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push(listMatch[1] ?? '');
      continue;
    }

    if (raw.trim() === '') {
      flushPara();
      flushList();
      flushTable();
      continue;
    }

    flushList();
    para.push(raw);
  }

  if (fence) {
    blocks.push({ type: 'code', lang: fence.lang, lines: fence.lines });
  }
  flushPara();
  flushList();
  flushTable();
  return blocks;
}

export function ResultMarkdown(props: { content: string }): JSX.Element {
  const blocks = parseBlocks(props.content.trim());
  if (blocks.length === 0) {
    return <div className="result-md" />;
  }

  return (
    <div className="result-md">
      {blocks.map((block, bi) => {
        const key = `rmd-${String(bi)}`;
        if (block.type === 'h') {
          const Tag = (`h${String(block.level)}` as 'h1' | 'h2' | 'h3');
          return (
            <Tag key={key} className={`result-md-h result-md-h${String(block.level)}`}>
              {renderInline(block.text, key)}
            </Tag>
          );
        }
        if (block.type === 'code') {
          return (
            <pre key={key} className="result-md-pre" data-lang={block.lang || undefined}>
              <code>{block.lines.join('\n')}</code>
            </pre>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={key} className="result-md-table-wrap">
              <table className="result-md-table">
                <thead>
                  <tr>
                    {block.headers.map((h, i) => (
                      <th key={`${key}-h${String(i)}`}>{renderInline(h, `${key}-h${String(i)}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={`${key}-r${String(ri)}`}>
                      {row.map((cell, ci) => (
                        <td key={`${key}-r${String(ri)}-c${String(ci)}`}>
                          {renderInline(cell, `${key}-r${String(ri)}-c${String(ci)}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === 'p') {
          return (
            <p key={key} className="result-md-p">
              {block.lines.map((line, li) => (
                <span key={`${key}-l${String(li)}`}>
                  {li > 0 ? <br /> : null}
                  {renderInline(line, `${key}-l${String(li)}`)}
                </span>
              ))}
            </p>
          );
        }
        const ListTag = block.type;
        return (
          <ListTag key={key} className="result-md-list">
            {block.items.map((item, li) => (
              <li key={`${key}-${String(li)}`}>{renderInline(item, `${key}-${String(li)}`)}</li>
            ))}
          </ListTag>
        );
      })}
    </div>
  );
}
