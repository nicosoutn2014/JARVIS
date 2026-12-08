import { gunzipSync, gzipSync } from 'node:zlib';
import type { AttachmentEncoding, ChatAttachmentRef } from '@jarvis/contracts';

export interface StoredAttachment {
  ref: ChatAttachmentRef;
  gzip: Buffer;
}

/** Skip gzip on the wire when it barely shrinks (JPEG/PNG/PDF/xlsx). */
const GZIP_WORTHWHILE = 0.92;

export function decodeAttachmentBytes(data: string, encoding: AttachmentEncoding): Buffer {
  const cleaned = data.includes(',') ? (data.split(',').pop() ?? data) : data;
  const raw = Buffer.from(cleaned, 'base64');
  if (raw.length === 0) throw new Error('empty_attachment');
  if (encoding !== 'gzip') return raw;
  try {
    return gunzipSync(raw);
  } catch {
    throw new Error('invalid_attachment_encoding');
  }
}

export function gzipBytes(buf: Buffer): Buffer {
  return gzipSync(buf, { level: 6 });
}

export function encodeAttachmentForWire(buf: Buffer): {
  data: string;
  encoding: AttachmentEncoding;
} {
  const gz = gzipBytes(buf);
  if (gz.length >= Math.floor(buf.length * GZIP_WORTHWHILE)) {
    return { data: buf.toString('base64'), encoding: 'identity' };
  }
  return { data: gz.toString('base64'), encoding: 'gzip' };
}
