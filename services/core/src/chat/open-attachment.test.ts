import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipBytes } from './attachment-codec.js';
import {
  materializeAttachment,
  safeAttachmentFilename,
  tempPathForAttachment,
} from './open-attachment.js';

describe('open attachment helpers', () => {
  it('sanitizes names so they cannot escape the temp dir', () => {
    expect(safeAttachmentFilename('../../etc/passwd')).toBe('passwd');
    expect(safeAttachmentFilename('funnel.csv')).toBe('funnel.csv');
    expect(safeAttachmentFilename('a b/c.xlsx')).toBe('c.xlsx');
  });

  it('writes the decompressed bytes to a temp file', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-open-'));
    const raw = Buffer.from('sku,qty\ntaco,2\n');
    const dest = await materializeAttachment(
      {
        ref: {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          name: 'sales.csv',
          mime: 'text/csv',
          kind: 'spreadsheet',
          bytes: raw.length,
          storedBytes: 1,
          encoding: 'gzip',
        },
        gzip: gzipBytes(raw),
      },
      dir,
    );
    expect(path.dirname(dest)).toBe(dir);
    expect(path.basename(dest)).toBe(tempPathForAttachment('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'sales.csv', dir).split('/').pop());
    expect(await readFile(dest, 'utf8')).toBe('sku,qty\ntaco,2\n');
  });
});
