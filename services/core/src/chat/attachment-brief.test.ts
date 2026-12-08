import { describe, expect, it } from 'vitest';
import {
  buildAttachmentContext,
  findChatAttachment,
  shouldForwardAttachments,
  wrapAttachmentBrief,
} from './attachment-brief.js';
import { gzipBytes, type StoredAttachment } from './attachment-codec.js';

function stored(id: string, name: string): StoredAttachment {
  const raw = Buffer.from('x');
  return {
    ref: {
      id,
      name,
      mime: 'application/pdf',
      kind: 'pdf',
      bytes: raw.length,
      storedBytes: 1,
      encoding: 'gzip',
    },
    gzip: gzipBytes(raw),
  };
}

describe('shouldForwardAttachments', () => {
  const base = {
    agentId: 'coding',
    goal: 'Implement the parser',
    hasBrief: true,
  };

  it('never forwards to web', () => {
    expect(
      shouldForwardAttachments({
        ...base,
        agentId: 'web',
        goal: 'Search this remito pdf online',
        includeAttachments: true,
      }),
    ).toBe(false);
  });

  it('honors an explicit false even when the goal mentions a pdf', () => {
    expect(
      shouldForwardAttachments({
        ...base,
        goal: 'Ignore the attached remito.pdf and just list src',
        includeAttachments: false,
      }),
    ).toBe(false);
  });

  it('forwards when includeAttachments is true', () => {
    expect(shouldForwardAttachments({ ...base, includeAttachments: true })).toBe(true);
  });

  it('auto-detects file/extract needles in the goal or context', () => {
    expect(shouldForwardAttachments({ ...base, goal: 'Extract fields from this remito' })).toBe(
      true,
    );
    expect(
      shouldForwardAttachments({
        ...base,
        goal: 'Write the spec',
        context: 'Use the attached invoice screenshot',
      }),
    ).toBe(true);
    expect(shouldForwardAttachments({ ...base, goal: 'List files under src' })).toBe(false);
  });

  it('does nothing without a stored brief', () => {
    expect(shouldForwardAttachments({ ...base, includeAttachments: true, hasBrief: false })).toBe(
      false,
    );
  });
});

describe('findChatAttachment', () => {
  const items = [
    stored('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'old.pdf'),
    stored('bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '00002-00000390 (1).pdf'),
  ];

  it('picks the latest file when no query is given', () => {
    expect(findChatAttachment(items)?.ref.name).toBe('00002-00000390 (1).pdf');
  });

  it('matches id or a filename substring', () => {
    expect(findChatAttachment(items, { id: items[0]!.ref.id })?.ref.name).toBe('old.pdf');
    expect(findChatAttachment(items, { name: '00002-00000390' })?.ref.name).toBe(
      '00002-00000390 (1).pdf',
    );
  });
});

describe('buildAttachmentContext', () => {
  it('tells the model to reopen chat files instead of copying into the repo', () => {
    const text = buildAttachmentContext([stored('id-1', 'remito.pdf')], 'ACME 120');
    expect(text).toMatch(/read_attachment/);
    expect(text).toMatch(/remito\.pdf/);
    expect(text).toMatch(/do not ask to re-send/i);
    expect(text).toMatch(/Kimi 2\.5/);
    expect(text).toContain('ACME 120');
  });

  it('can omit the last-extract dump when history already has it', () => {
    const text = buildAttachmentContext([stored('id-1', 'remito.pdf')], 'ACME 120', {
      omitExtract: true,
    });
    expect(text).toMatch(/remito\.pdf/);
    expect(text).not.toContain('ACME 120');
    expect(text).not.toMatch(/Last extract/);
  });
});

describe('wrapAttachmentBrief', () => {
  it('labels the extract so specialists treat it as the file', () => {
    expect(wrapAttachmentBrief('### remito.pdf\nACME 120')).toMatch(
      /Attached files from this chat[\s\S]*ACME 120/,
    );
  });
});
