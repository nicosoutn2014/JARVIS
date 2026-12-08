import {
  ATTACHMENT_MAX_COUNT,
  classifyAttachment,
  type ChatAttachmentKind,
} from '@jarvis/contracts';

export interface PendingAttachment {
  id: string;
  name: string;
  mime: string;
  kind: ChatAttachmentKind;
  size: number;
  dataBase64: string;
  previewUrl?: string;
}

export interface AttachmentWire {
  name: string;
  mime: string;
  data: string;
  encoding: 'identity' | 'gzip';
}

export function filesFromClipboard(data: DataTransfer | null): File[] {
  if (!data) return [];
  const fromFiles = Array.from(data.files ?? []);
  if (fromFiles.length > 0) return fromFiles;
  const fromItems: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) fromItems.push(file);
  }
  return fromItems;
}

export function hasAttachableClipboard(data: DataTransfer | null): boolean {
  return filesFromClipboard(data).some((file) => classifyFile(file) !== null);
}

export function classifyFile(file: File): ChatAttachmentKind | null {
  const kind = classifyAttachment(file.name || guessName(file), file.type || '');
  if (kind === 'blocked' || kind === 'unsupported') return null;
  return kind;
}

export async function ingestAttachmentFiles(
  current: PendingAttachment[],
  files: File[],
): Promise<{ attachments: PendingAttachment[]; error?: string }> {
  const next: PendingAttachment[] = [];
  let error: string | undefined;
  for (const file of files) {
    const result = await fileToPending(file);
    if ('error' in result) {
      error = result.error;
      continue;
    }
    next.push(result);
  }
  if (next.length === 0) return { attachments: current, ...(error !== undefined ? { error } : {}) };
  const merged = mergePending(current, next);
  return error !== undefined && merged.error === undefined
    ? { ...merged, error }
    : merged;
}

export async function fileToPending(file: File): Promise<PendingAttachment | { error: string }> {
  const name = file.name && file.name !== 'image.png' ? file.name : guessName(file);
  const kind = classifyAttachment(name, file.type || '');
  if (kind === 'blocked') return { error: `Blocked file: ${name}` };
  if (kind === 'unsupported') {
    return { error: `Unsupported file: ${name}. Use a screenshot, PDF, CSV, or xlsx.` };
  }
  const buf = await file.arrayBuffer();
  const original = new Uint8Array(buf);
  const mime = file.type || fallbackMime(kind, name);
  const shrunk =
    kind === 'image' ? await maybeShrinkImage(original, mime, name) : { bytes: original, mime, name };
  const pending: PendingAttachment = {
    id: crypto.randomUUID(),
    name: shrunk.name,
    mime: shrunk.mime,
    kind,
    size: shrunk.bytes.byteLength,
    dataBase64: bufferToBase64(shrunk.bytes),
  };
  if (kind === 'image') {
    pending.previewUrl = URL.createObjectURL(
      new Blob([bytesAsBlobPart(shrunk.bytes)], { type: shrunk.mime }),
    );
  }
  return pending;
}

export function mergePending(
  current: PendingAttachment[],
  next: PendingAttachment[],
): { attachments: PendingAttachment[]; error?: string } {
  if (current.length + next.length > ATTACHMENT_MAX_COUNT) {
    return {
      attachments: current,
      error: `You can attach up to ${String(ATTACHMENT_MAX_COUNT)} files.`,
    };
  }
  return { attachments: [...current, ...next] };
}

export function revokePending(items: readonly PendingAttachment[]): void {
  for (const item of items) {
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
  }
}

export async function toWireAttachments(
  items: readonly PendingAttachment[],
): Promise<AttachmentWire[]> {
  return Promise.all(
    items.map(async (item) => {
      const raw = base64ToBytes(item.dataBase64);
      const encoded = await gzipIfSmaller(raw);
      return {
        name: item.name,
        mime: item.mime,
        data: encoded.data,
        encoding: encoded.encoding,
      };
    }),
  );
}

function bytesAsBlobPart(bytes: Uint8Array): BlobPart {
  return bytes.slice().buffer;
}

function guessName(file: File): string {
  const type = file.type;
  if (type === 'image/jpeg') return 'screenshot.jpg';
  if (type === 'image/webp') return 'screenshot.webp';
  if (type === 'image/gif') return 'screenshot.gif';
  if (type === 'application/pdf') return 'document.pdf';
  if (type === 'text/csv') return 'data.csv';
  return 'screenshot.png';
}

function fallbackMime(kind: ChatAttachmentKind, name: string): string {
  if (kind === 'pdf') return 'application/pdf';
  if (kind === 'spreadsheet') {
    return /\.xlsx$/i.test(name)
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv';
  }
  if (/\.jpe?g$/i.test(name)) return 'image/jpeg';
  if (/\.webp$/i.test(name)) return 'image/webp';
  if (/\.gif$/i.test(name)) return 'image/gif';
  return 'image/png';
}

const MAX_IMAGE_EDGE = 1600;
const JPEG_QUALITY = 0.82;
const GZIP_WORTHWHILE = 0.92;

async function maybeShrinkImage(
  bytes: Uint8Array,
  mime: string,
  name: string,
): Promise<{ bytes: Uint8Array; mime: string; name: string }> {
  if (mime === 'image/gif' || typeof createImageBitmap !== 'function') {
    return { bytes, mime, name };
  }
  try {
    const bitmap = await createImageBitmap(new Blob([bytesAsBlobPart(bytes)], { type: mime }));
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale >= 1 && bytes.byteLength < 400_000) {
      bitmap.close();
      return { bytes, mime, name };
    }
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height });
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return { bytes, mime, name };
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob =
      'convertToBlob' in canvas
        ? await (canvas as OffscreenCanvas).convertToBlob({
            type: 'image/jpeg',
            quality: JPEG_QUALITY,
          })
        : await new Promise<Blob>((resolve, reject) => {
            (canvas as HTMLCanvasElement).toBlob(
              (out) => (out ? resolve(out) : reject(new Error('toBlob'))),
              'image/jpeg',
              JPEG_QUALITY,
            );
          });
    if (blob.size >= bytes.byteLength) return { bytes, mime, name };
    const nextName = name.replace(/\.(png|webp|jpe?g)$/i, '.jpg');
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      mime: 'image/jpeg',
      name: nextName.endsWith('.jpg') ? nextName : `${name}.jpg`,
    };
  } catch {
    return { bytes, mime, name };
  }
}

async function gzipIfSmaller(
  bytes: Uint8Array,
): Promise<{ data: string; encoding: 'identity' | 'gzip' }> {
  if (typeof CompressionStream === 'undefined') {
    return { data: bufferToBase64(bytes), encoding: 'identity' };
  }
  const stream = new Blob([bytesAsBlobPart(bytes)]).stream().pipeThrough(new CompressionStream('gzip'));
  const gz = new Uint8Array(await new Response(stream).arrayBuffer());
  if (gz.byteLength >= Math.floor(bytes.byteLength * GZIP_WORTHWHILE)) {
    return { data: bufferToBase64(bytes), encoding: 'identity' };
  }
  return { data: bufferToBase64(gz), encoding: 'gzip' };
}

function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bufferToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
