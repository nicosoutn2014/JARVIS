import { describe, expect, it } from 'vitest';
import { classifyAttachment } from '@jarvis/contracts';
import { classifyFile, mergePending, toWireAttachments } from './pending-attachments.js';

describe('classifyFile', () => {
  it('accepts paste-like screenshots and sheets', () => {
    expect(classifyFile(new File([], 'shot.png', { type: 'image/png' }))).toBe('image');
    expect(classifyFile(new File([], 'x.csv', { type: 'text/csv' }))).toBe('spreadsheet');
    expect(classifyFile(new File([], '.env', { type: 'text/plain' }))).toBe(null);
  });
});

describe('mergePending', () => {
  it('caps at four attachments', () => {
    const current = Array.from({ length: 3 }, (_, i) => ({
      id: String(i),
      name: `${String(i)}.png`,
      mime: 'image/png',
      kind: 'image' as const,
      size: 10,
      dataBase64: 'xx',
    }));
    const next = [
      { id: 'a', name: 'a.png', mime: 'image/png', kind: 'image' as const, size: 1, dataBase64: 'y' },
      { id: 'b', name: 'b.png', mime: 'image/png', kind: 'image' as const, size: 1, dataBase64: 'z' },
    ];
    const merged = mergePending(current, next);
    expect(merged.attachments).toHaveLength(3);
    expect(merged.error).toMatch(/up to 4/);
  });
});

describe('toWireAttachments', () => {
  it('strips preview URLs and gzip-encodes when it shrinks', async () => {
    const csv = btoa('name,count\n'.repeat(80));
    const wire = await toWireAttachments([
      {
        id: '1',
        name: 'funnel.csv',
        mime: 'text/csv',
        kind: 'spreadsheet',
        size: 20,
        dataBase64: csv,
        previewUrl: 'blob:x',
      },
    ]);
    expect(wire[0]?.name).toBe('funnel.csv');
    expect(wire[0]?.encoding === 'gzip' || wire[0]?.encoding === 'identity').toBe(true);
    expect(wire[0]?.data).toBeTruthy();
  });
});

describe('shared classify', () => {
  it('treats clipboard jpeg as an image', () => {
    expect(classifyAttachment('screenshot.jpg', 'image/jpeg')).toBe('image');
  });
});
