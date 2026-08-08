import { lstat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  ResultPanelSchema,
  type ResultPanel,
  type ToolDeclaration,
} from '@jarvis/contracts';
import {
  resolveContainedFile,
  resolveCreatableContainedPath,
  toProjectRelative,
  SandboxError,
} from '@jarvis/project-sandbox';
import { isDesignOutputsWritePath, normalizeProjectRelPath } from './spec-auto-approve.js';
import {
  defaultProposalFileName,
  resolveProposalFolder,
  uniquifyFileNames,
} from './proposal-folder.js';
import type { RegisteredTool } from './types.js';

export const SaveResultPanelInputSchema = z.object({
  /**
   * Proposal name for the sticky folder `specs/proposals/YYYY-MM-DD-{slug}/`.
   * Omit on follow-up saves in the same chat to reuse the active folder.
   */
  name: z.string().min(1).max(120).optional(),
  /**
   * Optional file name inside the proposal folder (e.g. `flow.mmd`).
   * Defaults from panel kind + title. Ignored when saveAll is true (per-panel defaults).
   */
  filename: z.string().min(1).max(120).optional(),
  /**
   * Advanced override: full project-relative file path. Prefer omit — the tool
   * picks `specs/proposals/YYYY-MM-DD-name/` automatically.
   */
  path: z.string().min(1).max(240).optional(),
  panel: ResultPanelSchema.optional().describe(
    'Single panel to save. Omit with saveAll (or omit both) to save every Result dock panel.',
  ),
  /** Save every session Result dock panel into the proposal folder. */
  saveAll: z.boolean().default(false),
});

export const SaveResultPanelOutputSchema = z.object({
  ok: z.boolean(),
  folder: z.string().optional(),
  paths: z.array(z.string()).optional(),
  path: z.string().optional(),
  bytesWritten: z.number().int().nonnegative().optional(),
  kind: z.string().optional(),
  title: z.string().optional(),
  error: z.string().optional(),
  spokenHint: z.string().optional(),
});

export const saveResultPanelDeclaration: ToolDeclaration = {
  name: 'save_result_panel',
  description:
    'Save Result dock panels into a sticky proposal folder: ' +
    'specs/proposals/YYYY-MM-DD-{name}/. ' +
    'On "save the proposal" / "guardame la propuesta": pass `name` (short slug from the topic) ' +
    'and `saveAll: true` (writes every open panel). Follow-up saves in the same chat omit `name` ' +
    'to reuse the same folder. Mockups→.html, diagrams→.mmd, markdown→.md. ' +
    'Do not invent paths under src/ — folder is chosen automatically. ' +
    'Optional `path` is an advanced override only.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 4_000,
};

function cellText(value: string | number | boolean | null): string {
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

/** Serialize a panel to markdown (and optional JSON restore block). */
export function serializeResultPanelMarkdown(panel: ResultPanel): string {
  const lines: string[] = [`# ${panel.title}`, ''];
  if (panel.subtitle) {
    lines.push(`> ${panel.subtitle}`, '');
  }
  lines.push(`<!-- jarvis-result-panel kind=${panel.kind} -->`, '');

  switch (panel.kind) {
    case 'diagram': {
      lines.push('```mermaid', (panel.source ?? '').trim(), '```', '');
      break;
    }
    case 'markdown': {
      lines.push((panel.body ?? '').trim(), '');
      break;
    }
    case 'table': {
      const cols = panel.columns ?? [];
      const rows = panel.rows ?? [];
      if (cols.length > 0) {
        lines.push(`| ${cols.join(' | ')} |`);
        lines.push(`| ${cols.map(() => '---').join(' | ')} |`);
        for (const row of rows) {
          lines.push(`| ${row.map((c) => cellText(c).replace(/\|/g, '\\|')).join(' | ')} |`);
        }
        lines.push('');
      }
      break;
    }
    case 'chart': {
      const labels = panel.chart?.labels ?? [];
      const values = panel.chart?.values ?? [];
      lines.push('| Label | Value |', '| --- | --- |');
      for (let i = 0; i < labels.length; i++) {
        lines.push(`| ${labels[i] ?? ''} | ${String(values[i] ?? 0)} |`);
      }
      lines.push('');
      break;
    }
    case 'mockup':
    case 'wireframe': {
      lines.push(
        'HTML mockup — prefer the `.html` file in this folder.',
        '',
        '```html',
        (panel.html ?? '').trim(),
        '```',
        '',
      );
      break;
    }
    default:
      break;
  }

  lines.push('## Panel JSON', '', '```json', JSON.stringify(panel, null, 2), '```', '');
  return lines.join('\n');
}

function serializePanelFile(rel: string, panel: ResultPanel): string {
  const lower = rel.toLowerCase();
  if (lower.endsWith('.json')) {
    return `${JSON.stringify(panel, null, 2)}\n`;
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    const html = (panel.html ?? '').trim();
    if (html) return html.endsWith('\n') ? html : `${html}\n`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${panel.title}</title></head><body><h1>${panel.title}</h1><p>No html payload on panel.</p></body></html>\n`;
  }
  if (lower.endsWith('.mmd') && panel.kind === 'diagram') {
    return `${(panel.source ?? '').trim()}\n`;
  }
  return serializeResultPanelMarkdown(panel);
}

async function writeOneFile(
  root: string,
  rel: string,
  panel: ResultPanel,
): Promise<{ path: string; bytesWritten: number }> {
  const normalized = normalizeProjectRelPath(rel);
  if (!isDesignOutputsWritePath(normalized)) {
    throw new Error(
      'path_not_allowed: must be under specs/proposals/, docs/proposals/, or design-outputs/',
    );
  }
  const joined = path.resolve(root, normalized);
  if (!joined.startsWith(root + path.sep) && joined !== root) {
    throw new SandboxError('escape', 'Path escapes the project root');
  }

  let existing: Awaited<ReturnType<typeof lstat>> | undefined;
  try {
    existing = await lstat(joined);
  } catch {
    existing = undefined;
  }
  if (existing?.isSymbolicLink()) {
    throw new SandboxError('escape', 'Refusing to write through a symlink');
  }
  if (existing && !existing.isFile()) {
    throw new Error('path_not_file');
  }

  const content = serializePanelFile(normalized, panel);
  const target = await resolveCreatableContainedPath(root, normalized);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');
  const real = await resolveContainedFile(root, normalized);
  return {
    path: toProjectRelative(root, real),
    bytesWritten: Buffer.byteLength(content, 'utf8'),
  };
}

function safeFileName(name: string): string {
  return name.replace(/\\/g, '/').split('/').pop()!.replace(/^\.+/, '') || 'file.md';
}

export const saveResultPanelTool: RegisteredTool<
  typeof SaveResultPanelInputSchema,
  typeof SaveResultPanelOutputSchema
> = {
  declaration: saveResultPanelDeclaration,
  inputSchema: SaveResultPanelInputSchema,
  outputSchema: SaveResultPanelOutputSchema,
  async execute(input, ctx) {
    const stacked = ctx.store.sessionResultPanels();
    let panels: ResultPanel[];
    if (input.saveAll || (!input.panel && !input.path)) {
      // "guardame la propuesta" — persist every open Result dock panel.
      panels = stacked;
    } else if (input.panel) {
      panels = [input.panel];
    } else {
      // Explicit path with no panel → latest session panel.
      panels = stacked.slice(-1);
    }

    if (panels.length === 0) {
      return {
        ok: false,
        error: 'panel_required: show panels with present_result first, or pass panel',
      };
    }

    const root = ctx.project.rootPath;

    // Advanced: explicit full file path (single panel only).
    if (input.path?.trim()) {
      const rel = normalizeProjectRelPath(input.path);
      if (!isDesignOutputsWritePath(rel)) {
        return {
          ok: false,
          error:
            'path_not_allowed: path must be under specs/proposals/, docs/proposals/, or design-outputs/',
        };
      }
      const panel = input.panel ?? panels[0]!;
      try {
        const written = await writeOneFile(root, rel, panel);
        const folder = normalizeProjectRelPath(path.dirname(written.path));
        ctx.store.setActiveProposalFolder(
          folder,
          folder.split('/').pop()?.replace(/^\d{4}-\d{2}-\d{2}-/, '') ?? 'proposal',
        );
        return {
          ok: true,
          folder,
          path: written.path,
          paths: [written.path],
          bytesWritten: written.bytesWritten,
          kind: panel.kind,
          title: panel.title,
          spokenHint: `Saved ${panel.kind} to ${written.path}.`,
        };
      } catch (err: unknown) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'save_failed',
        };
      }
    }

    const active = ctx.store.activeProposalFolder();
    // Only treat explicit `name` (or first-save title fallback) as a slug hint.
    // Follow-ups omit `name` and must reuse the sticky folder — do not re-slug
    // from panel titles or we'd create `…-experiences-proposal` beside `…-experiences`.
    const nameHint =
      input.name?.trim() ||
      (!active
        ? panels.find((p) => p.kind === 'markdown')?.title || panels[0]?.title
        : undefined);

    const resolved = await resolveProposalFolder({
      projectRoot: root,
      ...(nameHint ? { name: nameHint } : {}),
      ...(active ? { active } : {}),
    });
    ctx.store.setActiveProposalFolder(resolved.folder, resolved.slug);

    const fileNames = uniquifyFileNames(
      panels.map((p) => {
        if (panels.length === 1 && input.filename?.trim()) {
          return safeFileName(input.filename.trim());
        }
        return defaultProposalFileName(p);
      }),
    );

    const paths: string[] = [];
    let bytesWritten = 0;
    try {
      for (let i = 0; i < panels.length; i++) {
        const rel = `${resolved.folder}/${fileNames[i]!}`;
        const written = await writeOneFile(root, rel, panels[i]!);
        paths.push(written.path);
        bytesWritten += written.bytesWritten;
      }
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'save_failed',
        folder: resolved.folder,
        paths,
      };
    }

    const hint =
      paths.length === 1
        ? `Saved to ${paths[0]}.`
        : `Saved ${String(paths.length)} files under ${resolved.folder}.`;

    return {
      ok: true,
      folder: resolved.folder,
      paths,
      path: paths[0],
      bytesWritten,
      kind: panels.length === 1 ? panels[0]!.kind : 'bundle',
      title: nameHint,
      spokenHint: hint,
    };
  },
};
