import type { JarvisEvent } from '@jarvis/contracts';
import type { CoreStore } from './store.js';
import { invokeTool } from './tools/registry.js';

export interface InspectResult {
  summary: string;
  events: JarvisEvent[];
}

/**
 * Deterministic sandbox inspect used until the Ollama gateway (Prompt 2)
 * routes questions through the model. Always lists the project root; also
 * runs search_text when the question is long enough to be a useful query.
 */
export async function inspectProject(store: CoreStore, question: string): Promise<InspectResult> {
  const project = store.project;
  const session = store.session;
  if (!project || !session) {
    throw new Error('no_project');
  }

  const events: JarvisEvent[] = [];
  const list = await invokeTool({
    toolName: 'list_files',
    input: { path: '.', maxDepth: 2, maxEntries: 100 },
    project,
    sessionId: session.id,
    store,
  });
  events.push(...list.events);

  const trimmed = question.trim();
  let searchSummary = '';
  if (trimmed.length >= 2) {
    const search = await invokeTool({
      toolName: 'search_text',
      input: { query: trimmed, path: '.', maxMatches: 20 },
      project,
      sessionId: session.id,
      store,
    });
    events.push(...search.events);
    if (search.result.status === 'ok' && search.result.output) {
      const out = search.result.output as {
        matches: { path: string; line: number }[];
        truncated: boolean;
      };
      searchSummary =
        out.matches.length === 0
          ? `No text matches for “${trimmed}”.`
          : `Found ${out.matches.length} match(es) for “${trimmed}”${out.truncated ? ' (truncated)' : ''}: ` +
            out.matches
              .slice(0, 8)
              .map((m) => `${m.path}:${m.line}`)
              .join(', ') +
            (out.matches.length > 8 ? '…' : '');
    } else {
      searchSummary = `Search failed: ${search.result.error ?? 'unknown'}`;
    }
  }

  let listSummary = 'Could not list project files.';
  if (list.result.status === 'ok' && list.result.output) {
    const out = list.result.output as {
      entries: { path: string; type: string }[];
      truncated: boolean;
      ignoredDirsSkipped: number;
    };
    const dirs = out.entries.filter((e) => e.type === 'dir').length;
    const files = out.entries.filter((e) => e.type === 'file').length;
    const top = out.entries
      .slice(0, 15)
      .map((e) => `${e.type === 'dir' ? '[dir]' : '[file]'} ${e.path}`)
      .join('\n');
    listSummary =
      `Project “${project.displayName}” — ${files} file(s), ${dirs} dir(s)` +
      `${out.truncated ? ' (listing truncated)' : ''}` +
      `${out.ignoredDirsSkipped > 0 ? `; skipped ${out.ignoredDirsSkipped} ignored dir(s)` : ''}.\n` +
      (top || '(empty)');
  } else {
    listSummary = `List failed: ${list.result.error ?? 'unknown'}`;
  }

  const summary = [
    'Sandbox inspect (no model yet — Prompt 2 will route through Ollama).',
    '',
    listSummary,
    searchSummary ? `\n${searchSummary}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { summary, events };
}
