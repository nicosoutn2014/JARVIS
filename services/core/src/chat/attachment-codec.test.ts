import { describe, expect, it } from 'vitest';
import { decodeAttachmentBytes, encodeAttachmentForWire, gzipBytes } from './attachment-codec.js';

describe('attachment codec', () => {
  it('round-trips gzip on the wire', () => {
    const raw = Buffer.from('sku,qty\n'.repeat(200));
    const encoded = encodeAttachmentForWire(raw);
    expect(encoded.encoding).toBe('gzip');
    expect(encoded.data.length).toBeLessThan(raw.toString('base64').length);
    expect(decodeAttachmentBytes(encoded.data, 'gzip').equals(raw)).toBe(true);
  });

  it('keeps identity when gzip is not worth it', () => {
    const raw = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 1, 2, 3, 4, 5]);
    const encoded = encodeAttachmentForWire(raw);
    expect(encoded.encoding).toBe('identity');
    expect(decodeAttachmentBytes(encoded.data, 'identity').equals(raw)).toBe(true);
  });

  it('rejects truncated gzip', () => {
    expect(() => decodeAttachmentBytes(Buffer.from('nope').toString('base64'), 'gzip')).toThrow(
      /invalid_attachment_encoding/,
    );
  });

  it('gzipBytes is gunzip-compatible', () => {
    const raw = Buffer.from('hello-jarvis');
    expect(decodeAttachmentBytes(gzipBytes(raw).toString('base64'), 'gzip').toString()).toBe(
      'hello-jarvis',
    );
  });
});
