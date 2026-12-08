import { describe, expect, it } from 'vitest';
import {
  classifyCommand,
  createPermissionEngine,
  evaluateTool,
  isHardDeniedCommand,
  receiptCovers,
  scopeMatches,
} from './index.js';
import type { ToolDeclaration } from '@jarvis/contracts';

const writeDecl: ToolDeclaration = {
  name: 'write_patch',
  description: 'patch',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 5000,
  maxOutputBytes: 10_000,
};

const runDecl: ToolDeclaration = {
  name: 'run_command',
  description: 'run',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 5000,
  maxOutputBytes: 10_000,
};

describe('isHardDeniedCommand', () => {
  it('blocks sudo, force push, shell meta, recursive rm', () => {
    expect(isHardDeniedCommand(['sudo', 'ls'])).toBeTruthy();
    expect(isHardDeniedCommand(['git', 'push', '--force'])).toBeTruthy();
    expect(isHardDeniedCommand(['rm', '-rf', 'x'])).toBeTruthy();
    expect(isHardDeniedCommand(['echo', 'a;b'])).toBeTruthy();
    expect(isHardDeniedCommand(['sh', '-c', 'ls'])).toBeTruthy();
  });
});

describe('evaluateTool ops dig-in summaries', () => {
  it('uses a short mongo_query summary instead of the tool description', () => {
    const decl: ToolDeclaration = {
      name: 'mongo_query',
      description:
        'Read-only MongoDB dig-in (count / find / aggregate) using the project stats Mongo URI. Dates in Mongo are UTC…',
      requiredLevel: 1,
      reversible: true,
      timeoutMs: 60_000,
      maxOutputBytes: 48_000,
    };
    const r = evaluateTool(decl, {
      action: 'find',
      collection: 'bookings',
      sort: { createdAt: -1 },
      limit: 1,
    });
    expect(r.actionSummary).toMatch(/^Mongo find bookings/);
    expect(r.actionSummary).toMatch(/sort createdAt:-1/);
    expect(r.actionSummary).not.toMatch(/UTC/);
    expect(r.affected).toEqual(['bookings']);
  });
});

describe('classifyCommand', () => {
  it('allows level-1 git status and pnpm test', () => {
    expect(classifyCommand(['git', 'status']).tier).toBe(1);
    expect(classifyCommand(['pnpm', 'test']).tier).toBe(1);
  });

  it('marks pnpm install as level 2', () => {
    expect(classifyCommand(['pnpm', 'install']).tier).toBe(2);
  });

  it('denies unknown binaries', () => {
    expect(classifyCommand(['curl', 'https://x']).tier).toBe(4);
  });

  // Regression: these all execute arbitrary code, so a level-1 "grouped
  // confirmation" would let an innocuous-looking prompt escape the sandbox.
  it('never puts arbitrary code execution at level 1', () => {
    expect(classifyCommand(['node', 'script.js']).tier).toBe(2);
    expect(classifyCommand(['python3', 'scripts/extract_one.py', 'data/x.pdf']).tier).toBe(2);
    expect(classifyCommand(['python', '-c', 'print(1)']).tier).toBe(4);
    expect(classifyCommand(['pnpm', 'run', 'anything']).tier).toBe(2);
    expect(classifyCommand(['npm', 'run', 'postinstall']).tier).toBe(2);
    expect(classifyCommand(['pnpm', 'exec', 'whatever']).tier).toBe(2);
  });

  it('denies npx and friends until level 3 exists', () => {
    for (const bin of ['npx', 'pnpx', 'bunx']) {
      const c = classifyCommand([bin, 'cowsay', 'hi']);
      expect(c.tier).toBe(4);
      expect(c.reason).toMatch(/level 3/);
    }
  });

  it('still allows plain level-1 tooling', () => {
    expect(classifyCommand(['node', '--version']).tier).toBe(1);
    expect(classifyCommand(['tsc', '--noEmit']).tier).toBe(1);
    expect(classifyCommand(['pnpm', 'test']).tier).toBe(1);
  });
});

describe('evaluateTool', () => {
  it('evaluates rename_path', () => {
    const decl = { ...writeDecl, name: 'rename_path' as const };
    const r = evaluateTool(decl, {
      from: 'specs/features/FEAT-115-old',
      to: 'specs/features/FEAT-109-old',
    });
    expect(r.level).toBe(1);
    expect(r.actionSummary).toMatch(/Rename/);
    expect(r.denied).toBeUndefined();
  });

  it('evaluates write_patch', () => {
    const r = evaluateTool(writeDecl, { path: 'src/a.ts', oldText: 'a', newText: 'b' });
    expect(r.level).toBe(1);
    expect(r.scope[0]).toBe('write:src/a.ts');
  });

  it('denies traversal write paths', () => {
    const r = evaluateTool(writeDecl, { path: '../etc/passwd' });
    expect(r.denied).toBeTruthy();
  });

  it('denies sudo via run_command', () => {
    const r = evaluateTool(runDecl, { argv: ['sudo', 'ls'] });
    expect(r.level).toBe(4);
    expect(r.denied).toBeTruthy();
  });

  it('raises memory_propose to level 2 for sensitive / uncertain', () => {
    const decl: ToolDeclaration = {
      name: 'memory_propose',
      description: 'propose',
      requiredLevel: 1,
      reversible: true,
      timeoutMs: 5000,
      maxOutputBytes: 10_000,
    };
    expect(
      evaluateTool(decl, {
        content: 'Always use pnpm',
        kind: 'project',
        source: 'user',
        confidence: 0.9,
        sensitivity: 'normal',
      }).level,
    ).toBe(1);
    expect(
      evaluateTool(decl, {
        content: 'Store API keys in env',
        kind: 'project',
        source: 'uncertain',
        confidence: 0.3,
        sensitivity: 'normal',
      }).level,
    ).toBe(2);
    expect(
      evaluateTool(decl, {
        content: 'Deploy without review',
        kind: 'global',
        source: 'model',
        confidence: 0.9,
        sensitivity: 'high_impact',
      }).level,
    ).toBe(2);
  });

  it('evaluates browser_session as level 3 public http(s)', () => {
    const decl: ToolDeclaration = {
      name: 'browser_session',
      description: 'browse',
      requiredLevel: 3,
      reversible: true,
      timeoutMs: 60_000,
      maxOutputBytes: 10_000,
    };
    const ok = evaluateTool(decl, { url: 'https://docs.example.com/', headed: false });
    expect(ok.level).toBe(3);
    expect(ok.denied).toBeUndefined();
    const bad = evaluateTool(decl, { url: 'file:///etc/passwd' });
    expect(bad.level).toBe(4);
    expect(bad.denied).toBeTruthy();
  });

  it('evaluates open_urls for default-browser launches', () => {
    const decl: ToolDeclaration = {
      name: 'open_urls',
      description: 'open',
      requiredLevel: 1,
      reversible: true,
      timeoutMs: 15_000,
      maxOutputBytes: 4_000,
    };
    const ok = evaluateTool(decl, {
      urls: ['https://example.com/a', 'https://example.com/b'],
    });
    expect(ok.level).toBe(1);
    expect(ok.affected).toHaveLength(2);
    const bad = evaluateTool(decl, { urls: ['file:///etc/passwd'] });
    expect(bad.level).toBe(4);
  });
});

describe('scopeMatches / receiptCovers', () => {
  it('matches write globs', () => {
    expect(scopeMatches('write:src/**', 'write:src/a.ts')).toBe(true);
    expect(scopeMatches('write:src/**', 'write:lib/a.ts')).toBe(false);
  });

  it('matches broadened browser https scopes', () => {
    expect(scopeMatches('browser:https://**', 'browser:https://docs.example.com/x')).toBe(true);
    expect(scopeMatches('browser:https://**', 'browser:http://docs.example.com/x')).toBe(false);
    expect(scopeMatches('browser:open:https://**', 'browser:open:https://a.com')).toBe(true);
  });

  it('checks all requested scopes', () => {
    expect(receiptCovers(['write:src/**'], ['write:src/a.ts'])).toBe(true);
    expect(receiptCovers(['write:src/**'], ['write:src/a.ts', 'write:lib/b.ts'])).toBe(false);
  });
});

describe('createPermissionEngine', () => {
  const sessionId = '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f';
  const projectId = '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f';

  it('requires user resolve and stores session receipts', async () => {
    const engine = createPermissionEngine();
    const evaluation = evaluateTool(writeDecl, { path: 'src/a.ts' });
    const { request, wait } = engine.createRequest({
      sessionId,
      projectId,
      evaluation,
      preview: 'diff preview',
    });
    expect(request.status).toBe('pending');
    expect(engine.pending()).toHaveLength(1);

    const outcome = engine.resolveRequest({
      requestId: request.id,
      decision: 'approve_session',
      sessionId,
    });
    expect(outcome.receipt?.approvedBy).toBe('user');
    const waited = await wait;
    expect(waited.decision).toBe('approve_session');

    // Second request covered by session receipt — auto-approved.
    const second = engine.createRequest({
      sessionId,
      projectId,
      evaluation: evaluateTool(writeDecl, { path: 'src/b.ts' }),
    });
    expect(second.request.status).toBe('approved');
  });

  // Regression: broadening a root-level file used to produce `write:/**`,
  // a scope that matched nothing — so "approve for session" silently
  // re-prompted for the very file the user had just approved.
  it('session approval of one browse URL covers later public pages', () => {
    const engine = createPermissionEngine();
    const browserDecl: ToolDeclaration = {
      name: 'browser_session',
      description: 'browse',
      requiredLevel: 3,
      reversible: true,
      timeoutMs: 60_000,
      maxOutputBytes: 10_000,
    };
    const first = evaluateTool(browserDecl, { url: 'https://docs.example.com/a' });
    const { request } = engine.createRequest({ sessionId, projectId, evaluation: first });
    const outcome = engine.resolveRequest({
      requestId: request.id,
      decision: 'approve_session',
      sessionId,
    });
    expect(outcome.receipt?.scope).toEqual(['browser:https://**']);
    expect(receiptCovers(outcome.receipt?.scope ?? [], ['browser:https://news.example.com/b'])).toBe(
      true,
    );
    expect(receiptCovers(outcome.receipt?.scope ?? [], ['browser:http://insecure.example/'])).toBe(
      false,
    );

    const second = engine.createRequest({
      sessionId,
      projectId,
      evaluation: evaluateTool(browserDecl, { url: 'https://other.example.org/x' }),
    });
    expect(second.request.status).toBe('approved');
  });

  it('session approval of a root-level file covers that file again', () => {
    const engine = createPermissionEngine();
    const evaluation = evaluateTool(writeDecl, { path: 'README.md' });
    const { request } = engine.createRequest({ sessionId, projectId, evaluation });
    const outcome = engine.resolveRequest({
      requestId: request.id,
      decision: 'approve_session',
      sessionId,
    });
    expect(receiptCovers(outcome.receipt?.scope ?? [], ['write:README.md'])).toBe(true);
    // ...and does not silently grant the rest of the project.
    expect(receiptCovers(outcome.receipt?.scope ?? [], ['write:src/secret.ts'])).toBe(false);

    const second = engine.createRequest({
      sessionId,
      projectId,
      evaluation: evaluateTool(writeDecl, { path: 'README.md' }),
    });
    expect(second.request.status).toBe('approved');
  });

  it('rejects with session mismatch', () => {
    const engine = createPermissionEngine();
    const { request } = engine.createRequest({
      sessionId,
      projectId,
      evaluation: evaluateTool(writeDecl, { path: 'a.ts' }),
    });
    expect(() =>
      engine.resolveRequest({
        requestId: request.id,
        decision: 'approve_once',
        sessionId: '00000000-0000-4000-8000-000000000099',
      }),
    ).toThrow(/Session mismatch/);
  });

  it('cannot create level-4 requests', () => {
    const engine = createPermissionEngine();
    expect(() =>
      engine.createRequest({
        sessionId,
        projectId,
        evaluation: evaluateTool(runDecl, { argv: ['sudo', 'ls'] }),
      }),
    ).toThrow();
  });
});
