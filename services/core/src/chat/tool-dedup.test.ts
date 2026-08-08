import type { ToolDeclaration } from '@jarvis/contracts';
import { describe, expect, it } from 'vitest';
import { createToolDedup, dedupableToolNames, isDedupableTool, keyFor } from './tool-dedup.js';
import { listToolDeclarations } from '../tools/registry.js';

function declaration(over: Partial<ToolDeclaration>): ToolDeclaration {
  return {
    name: 'some_tool',
    description: 'd',
    requiredLevel: 1,
    reversible: true,
    timeoutMs: 1_000,
    maxOutputBytes: 1_000,
    ...over,
  };
}

describe('keyFor', () => {
  it('is stable across argument key order', () => {
    expect(keyFor('mongo_query', { action: 'count', collection: 'users' })).toBe(
      keyFor('mongo_query', { collection: 'users', action: 'count' }),
    );
  });

  it('separates different arguments and different tools', () => {
    expect(keyFor('mongo_query', { collection: 'users' })).not.toBe(
      keyFor('mongo_query', { collection: 'dishes' }),
    );
    expect(keyFor('a', { x: 1 })).not.toBe(keyFor('b', { x: 1 }));
  });

  it('ignores undefined values and handles nested shapes', () => {
    expect(keyFor('t', { a: 1, b: undefined })).toBe(keyFor('t', { a: 1 }));
    expect(keyFor('t', { p: [{ $match: { x: 1 } }] })).toBe(
      keyFor('t', { p: [{ $match: { x: 1 } }] }),
    );
  });
});

describe('isDedupableTool', () => {
  it('accepts listed readers', () => {
    expect(isDedupableTool(declaration({ name: 'mongo_query' }))).toBe(true);
    expect(isDedupableTool(declaration({ name: 'read_file', requiredLevel: 0 }))).toBe(true);
  });

  it('rejects anything not on the list, reversible or not', () => {
    // Both are reversible at level 1 — the reason the list is explicit.
    expect(isDedupableTool(declaration({ name: 'write_patch' }))).toBe(false);
    expect(isDedupableTool(declaration({ name: 'run_command' }))).toBe(false);
  });

  it('rejects a listed tool that needs approval', () => {
    expect(isDedupableTool(declaration({ name: 'read_file', requiredLevel: 2 }))).toBe(false);
  });
});

describe('dedupableToolNames against the real registry', () => {
  const names = dedupableToolNames(listToolDeclarations());

  it('includes the pure readers', () => {
    for (const name of ['read_file', 'list_files', 'mongo_query', 'mongo_schema', 'brain_search']) {
      expect(names).toContain(name);
    }
  });

  it('excludes every tool that writes, mutates or has an outbound effect', () => {
    for (const name of [
      'write_patch',
      'rename_path',
      'run_command',
      'run_tests',
      'create_commit',
      'create_branch',
      'stage_files',
      'start_service',
      'stop_service',
      'browser_session',
      'stats_collect',
      'stats_mark_briefed',
      'mail_triage',
      'autonomy_ledger',
      'sentry_issues',
      'present_result',
      'save_conversation',
      'select_project',
      'delegate',
      'cancel_job',
      'memory_propose',
      'memory_forget',
      'memory_update',
    ]) {
      expect(names).not.toContain(name);
    }
  });
});

describe('createToolDedup', () => {
  const dedupable = new Set(['mongo_query']);

  it('returns nothing before the first call', () => {
    const dedup = createToolDedup(dedupable);
    expect(dedup.lookup('mongo_query', { collection: 'users' })).toBeUndefined();
  });

  it('replays a trimmed copy and names the earlier round', () => {
    const dedup = createToolDedup(dedupable);
    dedup.remember('mongo_query', { collection: 'users' }, 'x'.repeat(5_000), 2);

    const hit = dedup.lookup('mongo_query', { collection: 'users' })!;
    expect(hit.round).toBe(2);
    expect(hit.payload.length).toBeLessThan(1_000);
    expect(hit.payload).toContain('duplicate_of_round');
  });

  it('never caches a tool outside the dedupable set', () => {
    const dedup = createToolDedup(dedupable);
    dedup.remember('write_patch', { path: 'a.ts' }, 'applied', 1);
    expect(dedup.lookup('write_patch', { path: 'a.ts' })).toBeUndefined();
  });
});
