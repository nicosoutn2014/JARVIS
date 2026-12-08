import { describe, expect, it } from 'vitest';
import {
  classifyAttachment,
  imageMimeFromName,
  ATTACHMENT_MAX_COUNT,
} from '@jarvis/contracts';
import { getProfile } from '@jarvis/model-gateway';
import {
  attachmentBriefFromPrepared,
  isSparsePdfText,
  mergeUserMessageWithAttachments,
  parseIncomingAttachments,
  pickVisionProfile,
  prepareChatAttachments,
} from './attachments.js';

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('classifyAttachment', () => {
  it('accepts screenshots, PDFs, and spreadsheets', () => {
    expect(classifyAttachment('shot.png', 'image/png')).toBe('image');
    expect(classifyAttachment('paste.jpg', 'image/jpeg')).toBe('image');
    expect(classifyAttachment('doc.pdf', 'application/pdf')).toBe('pdf');
    expect(classifyAttachment('export.csv', 'text/csv')).toBe('spreadsheet');
    expect(classifyAttachment('book.xlsx', 'application/octet-stream')).toBe('spreadsheet');
  });

  it('blocks secrets and old .xls', () => {
    expect(classifyAttachment('.env', 'text/plain')).toBe('blocked');
    expect(classifyAttachment('id_rsa.pem', 'application/x-pem-file')).toBe('blocked');
    expect(classifyAttachment('legacy.xls', 'application/vnd.ms-excel')).toBe('unsupported');
  });
});

describe('prepareChatAttachments', () => {
  it('keeps images as vision parts and does not invent extract text', async () => {
    const prepared = await prepareChatAttachments([
      { name: 'shot.png', mime: 'image/png', data: PNG_1X1 },
    ]);
    expect(prepared.images).toHaveLength(1);
    expect(prepared.images[0]?.mime).toBe('image/png');
    expect(prepared.textBlock).toBe('');
    expect(prepared.labels[0]).toContain('shot.png');
  });

  it('soft-fails unreadable PDFs instead of throwing', async () => {
    const prepared = await prepareChatAttachments([
      {
        name: 'broken.pdf',
        mime: 'application/pdf',
        data: Buffer.from('%PDF-1.4 not-a-real-pdf').toString('base64'),
      },
    ]);
    expect(prepared.textBlock).toMatch(/broken\.pdf/);
    expect(prepared.images).toHaveLength(0);
  });

  it('accepts gzip-encoded CSV on the wire', async () => {
    const { encodeAttachmentForWire } = await import('./attachment-codec.js');
    const raw = Buffer.from('name,count\nalpha,2\nbeta,5\n');
    const encoded = encodeAttachmentForWire(raw);
    const prepared = await prepareChatAttachments([
      { name: 'funnel.csv', mime: 'text/csv', data: encoded.data, encoding: encoded.encoding },
    ]);
    expect(prepared.textBlock).toContain('alpha');
    expect(prepared.stored[0]?.ref.encoding).toBe('gzip');
    expect(prepared.stored[0]?.gzip.length).toBeGreaterThan(0);
  });

  it('extracts CSV into a text block', async () => {
    const csv = Buffer.from('name,count\nalpha,2\nbeta,5\n').toString('base64');
    const prepared = await prepareChatAttachments([
      { name: 'funnel.csv', mime: 'text/csv', data: csv },
    ]);
    expect(prepared.images).toHaveLength(0);
    expect(prepared.textBlock).toContain('funnel.csv');
    expect(prepared.textBlock).toContain('alpha');
    expect(prepared.textBlock).toContain('beta');
  });

  it('extracts the first sheet of an xlsx', async () => {
    const ExcelJS = await loadExcel();
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Sales');
    sheet.addRow(['sku', 'qty']);
    sheet.addRow(['taco', 12]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const prepared = await prepareChatAttachments([
      {
        name: 'sales.xlsx',
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        data: buf.toString('base64'),
      },
    ]);
    expect(prepared.textBlock).toContain('Sales');
    expect(prepared.textBlock).toContain('taco');
  });

  it('rejects too many or blocked files', async () => {
    await expect(
      prepareChatAttachments(
        Array.from({ length: ATTACHMENT_MAX_COUNT + 1 }, (_, i) => ({
          name: `a${String(i)}.csv`,
          mime: 'text/csv',
          data: Buffer.from('a,b\n1,2\n').toString('base64'),
        })),
      ),
    ).rejects.toThrow(/too_many_attachments/);
    await expect(
      prepareChatAttachments([{ name: '.env', mime: 'text/plain', data: PNG_1X1 }]),
    ).rejects.toThrow(/blocked_attachment/);
  });
});

describe('isSparsePdfText', () => {
  it('treats page-count-only extracts as scans', () => {
    expect(isSparsePdfText('(1 page)\n(no extractable text)')).toBe(true);
    expect(isSparsePdfText('(2 pages)\n\n')).toBe(true);
    expect(isSparsePdfText(`(1 page)\n${'REMITO 00412 ACME line item kg '.repeat(12)}`)).toBe(
      false,
    );
  });
});

describe('attachmentBriefFromPrepared', () => {
  it('joins labels, extract, and vision describe', () => {
    const brief = attachmentBriefFromPrepared(
      {
        textBlock: '[Attached files]\n### remito.pdf (pdf)\nACME 120',
        images: [],
        labels: ['remito.pdf (pdf)'],
        stored: [],
      },
      '[Image description]\nStamp: recibido',
    );
    expect(brief).toContain('remito.pdf (pdf)');
    expect(brief).toContain('ACME 120');
    expect(brief).toContain('Stamp: recibido');
  });
});

describe('mergeUserMessageWithAttachments', () => {
  it('allows an attachments-only turn', () => {
    expect(
      mergeUserMessageWithAttachments('', {
        textBlock: '',
        images: [{ mime: 'image/png', data: 'xx', name: 'a.png' }],
        labels: ['a.png (image)'],
        stored: [],
      }),
    ).toContain('Attached: a.png (image)');
  });
});

describe('parseIncomingAttachments', () => {
  it('returns [] for missing and throws on junk', () => {
    expect(parseIncomingAttachments(undefined)).toEqual([]);
    expect(() => parseIncomingAttachments([{ name: 'x' }])).toThrow(/invalid_attachment/);
  });
});

describe('pickVisionProfile', () => {
  it('prefers Kimi K2.5 over Grok', () => {
    const picked = pickVisionProfile((id) => getProfile(id));
    expect(picked?.id).toBe('opencode-kimi-vision');
    expect(picked?.model).toBe('kimi-k2.5');
  });

  it('skips text-only resolvers', () => {
    expect(pickVisionProfile((id) => getProfile(id === 'x' ? 'mock' : 'mock'))).toBeUndefined();
  });
});

describe('imageMimeFromName', () => {
  it('normalizes jpeg aliases', () => {
    expect(imageMimeFromName('x.jpg', 'image/jpg')).toBe('image/jpeg');
  });
});

async function loadExcel(): Promise<typeof import('exceljs')> {
  const mod = (await import('exceljs')) as typeof import('exceljs') | { default: typeof import('exceljs') };
  if ('Workbook' in mod) return mod;
  return (mod as { default: typeof import('exceljs') }).default;
}
