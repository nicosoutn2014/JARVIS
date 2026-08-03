import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const SPEC_FILE_RE = /^(00|01|02|03|04)[-_]/i;
const CONTEXT_FILE_RE = /^(00|01)[-_]Context\.md$/i;
const AUTHOR_JARVIS_RE = /^\s*Author:\s*JARVIS\s*$/im;
const FEAT_DIR_RE = /^((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-(\d+))(?:-|$)/i;
const RENAME_RE =
  /\b(?:rename|renombr)\w*.*?\b((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d+)\b.*?\b((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d+)\b/i;
const FROM_TO_RE =
  /\bfrom\s+((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d+)\s+to\s+((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d+)\b/i;

export interface JobVerifyResult {
  ok: boolean;
  detail: string;
}

/** Parse `folder: specs/features/FEAT-…/` from the reserved-folder brief. */
export function extractReservedFolderRel(context: string | undefined): string | undefined {
  if (!context) return undefined;
  const m = context.match(/folder:\s*(specs\/features\/[^\s/]+(?:\/[^\s/]+)*)\/?/i);
  return m?.[1]?.replace(/\/$/, '');
}

/**
 * Spec must leave real 01–04 docs under the reserved folder (not an empty mkdir).
 */
export async function verifySpecFolderWritten(options: {
  rootPath: string;
  folderRel: string;
}): Promise<JobVerifyResult> {
  const abs = path.join(options.rootPath, ...options.folderRel.split('/'));
  let entries: string[];
  try {
    entries = await readdir(abs);
  } catch {
    return { ok: false, detail: `Spec folder missing: ${options.folderRel}` };
  }
  const docs = entries.filter((n) => SPEC_FILE_RE.test(n) && n.endsWith('.md'));
  if (docs.length < 3) {
    return {
      ok: false,
      detail: `Spec folder ${options.folderRel} has ${String(docs.length)} of 00/01–04 docs (need ≥3).`,
    };
  }
  const contextName = entries.find((n) => CONTEXT_FILE_RE.test(n));
  if (contextName) {
    try {
      const ctx = await readFile(path.join(abs, contextName), 'utf8');
      if (!AUTHOR_JARVIS_RE.test(ctx)) {
        return {
          ok: false,
          detail: `Spec ${options.folderRel}/${contextName} missing required line: Author: JARVIS`,
        };
      }
    } catch {
      return {
        ok: false,
        detail: `Spec ${options.folderRel}/${contextName} unreadable`,
      };
    }
  }
  return {
    ok: true,
    detail: `Verified ${options.folderRel} (${docs.length} spec files).`,
  };
}

/** Detect FEAT rename goals and check the filesystem under specs/features. */
export async function verifyFeatRenameIfRequested(options: {
  rootPath: string;
  goal: string;
  context?: string;
}): Promise<JobVerifyResult | undefined> {
  const blob = `${options.goal}\n${options.context ?? ''}`;
  const hit = blob.match(FROM_TO_RE) ?? blob.match(RENAME_RE);
  if (!hit?.[1] || !hit[2]) return undefined;

  const fromId = hit[1]!.toUpperCase();
  const toId = hit[2]!.toUpperCase();
  if (fromId === toId) return undefined;

  const featuresAbs = path.join(options.rootPath, 'specs', 'features');
  let names: string[];
  try {
    names = await readdir(featuresAbs);
  } catch {
    return { ok: false, detail: 'specs/features is missing — rename could not be verified.' };
  }

  const fromStill = names.filter((n) => {
    const m = n.match(FEAT_DIR_RE);
    return m?.[1]?.toUpperCase() === fromId;
  });
  const toPresent = names.filter((n) => {
    const m = n.match(FEAT_DIR_RE);
    return m?.[1]?.toUpperCase() === toId;
  });

  if (fromStill.length > 0) {
    return {
      ok: false,
      detail: `Rename incomplete: ${fromId} folder still exists (${fromStill.join(', ')}).`,
    };
  }
  if (toPresent.length === 0) {
    return {
      ok: false,
      detail: `Rename incomplete: no ${toId}-* folder under specs/features.`,
    };
  }
  return {
    ok: true,
    detail: `Verified rename ${fromId} → ${toId} (${toPresent[0]}).`,
  };
}
