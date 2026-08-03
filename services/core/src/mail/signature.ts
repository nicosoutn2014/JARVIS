import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MailSignature } from '@jarvis/contracts';

/** Fallback when the From mailbox is not support/soporte. */
export const FALLBACK_SIGNATURE_TEXT = 'Saludos!\nEquipo de Click&Chef';

const SUPPORT_SIGNATURE_REL = path.join('agents', 'assets', 'support_email_signature.png');

export function isSupportMailbox(account: string): boolean {
  const local = account.split('@')[0]?.toLowerCase() ?? '';
  return /\b(support|soporte)\b/.test(local) || /^(support|soporte)/.test(local);
}

export function jarvisRepoRootFromHere(moduleUrl: string = import.meta.url): string {
  // services/core/src/mail → repo root
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '../../../..');
}

export function supportSignaturePngPath(repoRoot = jarvisRepoRootFromHere()): string {
  return path.join(repoRoot, SUPPORT_SIGNATURE_REL);
}

/**
 * Resolve signature for the sending account.
 * Support/soporte → PNG from agents/assets; else text fallback.
 */
export async function resolveMailSignature(
  account: string,
  options?: { repoRoot?: string; readPng?: (abs: string) => Promise<Buffer> },
): Promise<MailSignature> {
  if (!isSupportMailbox(account)) {
    return { kind: 'text', text: FALLBACK_SIGNATURE_TEXT };
  }
  const abs = supportSignaturePngPath(options?.repoRoot);
  try {
    const buf = options?.readPng
      ? await options.readPng(abs)
      : await readFile(abs);
    return {
      kind: 'image',
      text: FALLBACK_SIGNATURE_TEXT,
      imageBase64: buf.toString('base64'),
      imageMime: 'image/png',
    };
  } catch {
    // Missing asset → still send a usable text footer.
    return { kind: 'text', text: FALLBACK_SIGNATURE_TEXT };
  }
}
