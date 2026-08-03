import type { ReactNode } from 'react';

/**
 * Lightweight markdown for chat bubbles: paragraphs, lists, bold, inline code.
 * Avoids a heavy renderer dependency for the transcript rail.
 */

const LIST_ITEM = /^\s*(?:[-*+•‣∙]|\d+\.)\s+(.*)$/;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const codeParts = text.split(/(`[^`]+`)/g);
  codeParts.forEach((part, i) => {
    const key = `${keyPrefix}-c${String(i)}`;
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      nodes.push(
        <code key={key} className="md-code">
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

type Block =
  | { type: 'p'; lines: string[] }
  | { type: 'ul' | 'ol'; items: string[] };

function parseBlocks(content: string): Block[] {
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { type: 'ul' | 'ol'; items: string[] } | null = null;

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

  for (const raw of lines) {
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
      continue;
    }
    flushList();
    para.push(raw);
  }
  flushPara();
  flushList();
  return blocks;
}

export function ChatMarkdown({ content }: { content: string }): React.JSX.Element {
  const blocks = parseBlocks(content.trim());
  if (blocks.length === 0) {
    return <div className="md-body" />;
  }

  return (
    <div className="md-body">
      {blocks.map((block, bi) => {
        const key = `blk-${String(bi)}`;
        if (block.type === 'ul' || block.type === 'ol') {
          const ListTag = block.type;
          return (
            <ListTag key={key} className="md-list">
              {block.items.map((item, li) => (
                <li key={`${key}-${String(li)}`}>
                  {renderInline(item, `${key}-${String(li)}`)}
                </li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={key} className="md-p">
            {block.lines.map((line, li) => (
              <span key={`${key}-l${String(li)}`}>
                {li > 0 ? <br /> : null}
                {renderInline(line, `${key}-l${String(li)}`)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
