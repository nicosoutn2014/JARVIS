import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type {
  ChatAttachmentKind,
  ChatAttachmentRef,
  ChatImagePart,
  ChatIncomingAttachment,
  ChatIncomingAttachmentDraft,
  ModelProfile,
} from '@jarvis/contracts';
import {
  ATTACHMENT_MAX_COUNT,
  ChatIncomingAttachmentSchema,
  classifyAttachment,
  imageMimeFromName,
  maxBytesForKind,
} from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import { decodeAttachmentBytes, gzipBytes, type StoredAttachment } from './attachment-codec.js';

export type { StoredAttachment };

const MAX_EXTRACT_CHARS = 24_000;
const SPARSE_PDF_CHARS = 200;
const MAX_PDF_VISION_PAGES = 3;
const MAX_SHEET_ROWS = 80;
const MAX_SHEET_COLS = 24;
const MAX_SHEETS = 3;
const VISION_DESCRIBE_MAX_CHARS = 4_000;

export interface PreparedAttachments {
  textBlock: string;
  images: ChatImagePart[];
  labels: string[];
  stored: StoredAttachment[];
}

export function parseIncomingAttachments(raw: unknown): ChatIncomingAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, i) => {
    const parsed = ChatIncomingAttachmentSchema.safeParse(item);
    if (!parsed.success) {
      throw new Error(`invalid_attachment:${String(i)}`);
    }
    return parsed.data;
  });
}

export async function prepareChatAttachments(
  incoming: ChatIncomingAttachmentDraft[],
): Promise<PreparedAttachments> {
  if (incoming.length > ATTACHMENT_MAX_COUNT) {
    throw new Error(`too_many_attachments:${String(ATTACHMENT_MAX_COUNT)}`);
  }
  const images: ChatImagePart[] = [];
  const sections: string[] = [];
  const labels: string[] = [];
  const stored: StoredAttachment[] = [];
  let extractBudget = MAX_EXTRACT_CHARS;

  for (const item of incoming) {
    const kind = classifyAttachment(item.name, item.mime);
    if (kind === 'blocked') throw new Error(`blocked_attachment:${item.name}`);
    if (kind === 'unsupported') throw new Error(`unsupported_attachment:${item.name}`);
    const buf = decodeAttachmentBytes(item.data, item.encoding ?? 'identity');
    if (buf.length > maxBytesForKind(kind)) {
      throw new Error(`attachment_too_large:${item.name}`);
    }
    labels.push(`${item.name} (${kind})`);
    const gzip = gzipBytes(buf);
    stored.push({
      ref: {
        id: randomUUID(),
        name: item.name,
        mime: item.mime,
        kind,
        bytes: buf.length,
        storedBytes: gzip.length,
        encoding: 'gzip',
      },
      gzip,
    });
    if (kind === 'image') {
      const mime = imageMimeFromName(item.name, item.mime);
      images.push({ mime, data: buf.toString('base64'), name: item.name });
      continue;
    }
    const extracted =
      kind === 'pdf' ? await extractPdf(buf, item.name) : await extractSpreadsheet(buf, item.name);
    if (kind === 'pdf' && isSparsePdfText(extracted)) {
      const pages = await tryPdfPageImages(buf, item.name, { cli: false });
      images.push(...pages);
    }
    const clipped = clipExtract(extracted, extractBudget);
    extractBudget = Math.max(0, extractBudget - clipped.length);
    sections.push(`### ${item.name} (${kind})\n${clipped}`);
  }

  return {
    textBlock: sections.length > 0 ? `[Attached files]\n${sections.join('\n\n')}` : '',
    images,
    labels,
    stored,
  };
}

export function mergeUserMessageWithAttachments(
  message: string,
  prepared: PreparedAttachments,
): string {
  const text = message.trim();
  const parts: string[] = [];
  if (text !== '') parts.push(text);
  if (prepared.labels.length > 0) {
    parts.push(`Attached: ${prepared.labels.join(', ')}.`);
  }
  if (prepared.textBlock !== '') parts.push(prepared.textBlock);
  if (parts.length === 0) return 'Please look at the attached file(s).';
  return parts.join('\n\n');
}

/** Prefer Click&Chef's Kimi vision model; Grok is the fallback. */
const VISION_PROFILE_IDS = ['opencode-kimi-vision', 'opencode-grok'] as const;

export function pickVisionProfile(
  resolveProfile: ((id: string) => ModelProfile) | undefined,
): ModelProfile | undefined {
  if (!resolveProfile) return undefined;
  for (const id of VISION_PROFILE_IDS) {
    const profile = resolveProfile(id);
    if (profile.supportsVision) return profile;
  }
  return undefined;
}

export async function describeImagesForTextModel(options: {
  images: ChatImagePart[];
  provider: ModelProvider;
  visionProfile?: ModelProfile;
  signal: AbortSignal;
}): Promise<string | undefined> {
  const profile = options.visionProfile;
  if (!profile?.supportsVision || options.images.length === 0) return undefined;
  const names = options.images.map((img) => img.name ?? 'image').join(', ');
  const prompt =
    `Transcribe and describe these attached image(s) (${names}) for another assistant that cannot see them. ` +
    'Copy visible text, numbers, tables, stamps, line items, and UI/error strings exactly. ' +
    'Then one short note on layout. English. No preamble.';
  const first: { role: 'user'; content: string; images: ChatImagePart[] } = {
    role: 'user',
    content: prompt,
    images: options.images,
  };
  let text = '';
  try {
    for await (const ev of options.provider.chat(
      {
        profileId: profile.id,
        messages: [first],
        tools: [],
        timeoutMs: 45_000,
      },
      profile,
      { signal: options.signal },
    )) {
      if (ev.type === 'text.delta') text += ev.text;
      if (ev.type === 'error') return undefined;
    }
  } catch {
    return undefined;
  }
  const clipped = text.trim().slice(0, VISION_DESCRIBE_MAX_CHARS);
  if (clipped === '') return undefined;
  return `[Image description]\n${clipped}`;
}

function clipExtract(text: string, budget: number): string {
  const trimmed = text.trim();
  if (trimmed === '') return '(no extractable text)';
  if (trimmed.length <= budget) return trimmed;
  if (budget < 40) return '…(truncated)';
  return `${trimmed.slice(0, budget - 16).trimEnd()}\n…(truncated)`;
}

export function isSparsePdfText(text: string): boolean {
  const body = text
    .replace(/^\(\d+ pages?\)\s*/i, '')
    .replace(/\(Could not extract[\s\S]*\)/g, '')
    .replace(/\(no extractable text\)/gi, '')
    .trim();
  return body.replace(/\s+/g, '').length < SPARSE_PDF_CHARS;
}

export async function extractPdfText(buf: Buffer, name: string): Promise<string> {
  return extractPdf(buf, name);
}

export async function tryPdfPageImages(
  buf: Buffer,
  name: string,
  options?: { cli?: boolean },
): Promise<ChatImagePart[]> {
  const fromLib = await renderPdfPagesUnpdf(buf, name);
  if (fromLib.length > 0) return fromLib;
  if (options?.cli === false) return [];
  return renderPdfPagesCli(buf, name);
}

async function pdfPageCount(buf: Buffer): Promise<number> {
  try {
    const unpdf = (await import('unpdf')) as {
      getDocumentProxy?: (data: Uint8Array) => Promise<{ numPages?: number }>;
    };
    if (!unpdf.getDocumentProxy) return 1;
    const pdf = await unpdf.getDocumentProxy(new Uint8Array(buf));
    return Math.max(1, Number(pdf.numPages ?? 1));
  } catch {
    return 1;
  }
}

async function renderPdfPagesUnpdf(buf: Buffer, name: string): Promise<ChatImagePart[]> {
  try {
    const unpdf = (await import('unpdf')) as {
      getDocumentProxy?: (data: Uint8Array) => Promise<{ numPages?: number }>;
      renderPageAsImage?: (
        pdf: unknown,
        page: number,
        opts?: { scale?: number },
      ) => Promise<Uint8Array | ArrayBuffer>;
    };
    if (!unpdf.getDocumentProxy || !unpdf.renderPageAsImage) return [];
    const pdf = await unpdf.getDocumentProxy(new Uint8Array(buf));
    const total = Number(pdf.numPages ?? 1);
    const pages = Math.min(Math.max(total, 1), MAX_PDF_VISION_PAGES);
    const images: ChatImagePart[] = [];
    const stem = name.replace(/\.pdf$/i, '') || 'page';
    for (let i = 1; i <= pages; i++) {
      const rendered = await unpdf.renderPageAsImage(pdf, i, { scale: 1.2 });
      const bytes = Buffer.from(
        rendered instanceof ArrayBuffer ? new Uint8Array(rendered) : rendered,
      );
      if (bytes.length < 80) continue;
      images.push({
        mime: 'image/png',
        data: bytes.toString('base64'),
        name: `${stem}-p${String(i)}.png`,
      });
    }
    return images;
  } catch {
    return [];
  }
}

function runCli(cmd: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 8_000 }, (err) => {
      resolve(!err);
    });
  });
}

async function pngsFromDir(dir: string, stem: string): Promise<ChatImagePart[]> {
  const names = (await readdir(dir))
    .filter((n) => /\.png$/i.test(n))
    .sort()
    .slice(0, MAX_PDF_VISION_PAGES);
  const images: ChatImagePart[] = [];
  for (const [i, file] of names.entries()) {
    const bytes = await readFile(path.join(dir, file));
    if (bytes.length < 80) continue;
    images.push({
      mime: 'image/png',
      data: bytes.toString('base64'),
      name: `${stem}-p${String(i + 1)}.png`,
    });
  }
  return images;
}

async function renderPdfPagesCli(buf: Buffer, name: string): Promise<ChatImagePart[]> {
  if (!buf.subarray(0, 5).toString('latin1').startsWith('%PDF')) return [];
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-pdf-'));
  const pdfPath = path.join(dir, 'doc.pdf');
  const stem = name.replace(/\.pdf$/i, '') || 'page';
  try {
    await writeFile(pdfPath, buf);
    const pages = Math.min(await pdfPageCount(buf), MAX_PDF_VISION_PAGES);
    const prefix = path.join(dir, 'page');
    const popped = await runCli('pdftoppm', [
      '-png',
      '-r',
      '120',
      '-f',
      '1',
      '-l',
      String(pages),
      pdfPath,
      prefix,
    ]);
    if (popped) {
      const images = await pngsFromDir(dir, stem);
      if (images.length > 0) return images;
    }
    if (process.platform === 'darwin') {
      const ok = await runCli('qlmanage', ['-t', '-s', '1600', '-o', dir, pdfPath]);
      if (ok) {
        const images = await pngsFromDir(dir, stem);
        if (images.length > 0) return images;
      }
    }
    return [];
  } catch {
    return [];
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function readStoredAttachment(
  item: StoredAttachment,
  options: {
    vision?: boolean;
    provider?: ModelProvider;
    resolveProfile?: (id: string) => ModelProfile;
    signal: AbortSignal;
  },
): Promise<{
  id: string;
  name: string;
  kind: ChatAttachmentKind;
  content: string;
  usedVision: boolean;
}> {
  const buf = gunzipSync(item.gzip);
  const kind = item.ref.kind;
  const vision = options.vision !== false;
  let text = '';
  let images: ChatImagePart[] = [];
  if (kind === 'image') {
    images = [
      {
        mime: imageMimeFromName(item.ref.name, item.ref.mime),
        data: buf.toString('base64'),
        name: item.ref.name,
      },
    ];
  } else if (kind === 'pdf') {
    text = await extractPdf(buf, item.ref.name);
    if (vision && isSparsePdfText(text)) {
      images = await tryPdfPageImages(buf, item.ref.name);
    }
  } else {
    text = await extractSpreadsheet(buf, item.ref.name);
  }
  let usedVision = false;
  if (vision && images.length > 0 && options.provider && options.resolveProfile) {
    const visionProfile = pickVisionProfile(options.resolveProfile);
    const described = await describeImagesForTextModel({
      images,
      provider: options.provider,
      ...(visionProfile !== undefined ? { visionProfile } : {}),
      signal: options.signal,
    });
    if (described) {
      usedVision = true;
      text = text.trim() === '' ? described : `${text.trim()}\n\n${described}`;
    } else if (kind === 'image') {
      text = '(Attached image could not be viewed.)';
    } else if (isSparsePdfText(text)) {
      text = `${text.trim()}\n\n(Scan: page images were rendered but vision returned nothing.)`;
    }
  } else if (kind === 'image') {
    text = '(Image in this chat — call read_attachment with vision to transcribe it.)';
  } else if (kind === 'pdf' && isSparsePdfText(text) && images.length === 0) {
    text = `${text.trim()}\n\n(Little extractable text — likely a scan. Vision page render was unavailable.)`;
  }
  return {
    id: item.ref.id,
    name: item.ref.name,
    kind,
    content: text,
    usedVision,
  };
}

export function attachmentBriefFromPrepared(
  prepared: PreparedAttachments,
  imageDescription?: string,
): string {
  const parts: string[] = [];
  if (prepared.labels.length > 0) parts.push(`Attached: ${prepared.labels.join(', ')}.`);
  if (prepared.textBlock !== '') parts.push(prepared.textBlock);
  if (imageDescription && imageDescription.trim() !== '') parts.push(imageDescription.trim());
  return parts.join('\n\n');
}

async function extractPdf(buf: Buffer, name: string): Promise<string> {
  try {
    const { extractText } = await import('unpdf');
    const result = await extractText(new Uint8Array(buf), { mergePages: true });
    const pages = result.totalPages;
    const body = result.text;
    const header = pages > 0 ? `(${String(pages)} page${pages === 1 ? '' : 's'})\n` : '';
    return `${header}${body}`;
  } catch {
    return `(Could not extract text from ${name}.)`;
  }
}

async function extractSpreadsheet(buf: Buffer, name: string): Promise<string> {
  if (/\.(csv|tsv)$/i.test(name)) {
    return extractDelimited(buf, /\.tsv$/i.test(name) ? '\t' : ',');
  }
  try {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    // exceljs types pin an older Node Buffer than @types/node 24.
    await wb.xlsx.load(buf as never);
    const sheets = wb.worksheets.slice(0, MAX_SHEETS);
    if (sheets.length === 0) return '(empty workbook)';
    const parts: string[] = [];
    for (const sheet of sheets) {
      const rows: string[] = [];
      let rowCount = 0;
      sheet.eachRow({ includeEmpty: false }, (row) => {
        if (rowCount >= MAX_SHEET_ROWS) return;
        const values = Array.isArray(row.values) ? row.values.slice(1, MAX_SHEET_COLS + 1) : [];
        rows.push(values.map(cellToString).join('\t'));
        rowCount += 1;
      });
      const more = sheet.rowCount > MAX_SHEET_ROWS ? `\n…(${String(sheet.rowCount)} rows total)` : '';
      parts.push(`Sheet “${sheet.name}”\n${rows.join('\n')}${more}`);
    }
    if (wb.worksheets.length > MAX_SHEETS) {
      parts.push(`…(${String(wb.worksheets.length - MAX_SHEETS)} more sheets omitted)`);
    }
    return parts.join('\n\n');
  } catch {
    return `(Could not parse spreadsheet ${name}.)`;
  }
}

function extractDelimited(buf: Buffer, fallback: ',' | '\t'): string {
  let text = buf.toString('utf8');
  if (text.includes('\uFFFD') && !text.includes(',')) {
    text = buf.toString('latin1');
  }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const header = lines[0] ?? '';
  const delim = header.includes('\t') ? '\t' : header.includes(';') ? ';' : fallback;
  const kept = lines.slice(0, MAX_SHEET_ROWS).map((line) => {
    const cols = line.split(delim).slice(0, MAX_SHEET_COLS);
    return cols.join('\t');
  });
  const more = lines.length > MAX_SHEET_ROWS ? `\n…(${String(lines.length)} rows total)` : '';
  return `${kept.join('\n')}${more}`;
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && value !== null && 'text' in value) {
    const text = (value as { text?: unknown }).text;
    if (typeof text === 'string') return text;
  }
  if (typeof value === 'object' && value !== null && 'result' in value) {
    return cellToString((value as { result?: unknown }).result);
  }
  return String(value);
}

type ExcelNS = typeof import('exceljs');

async function loadExcelJS(): Promise<ExcelNS> {
  const mod = (await import('exceljs')) as ExcelNS | { default: ExcelNS };
  if ('Workbook' in mod) return mod;
  return (mod as { default: ExcelNS }).default;
}
