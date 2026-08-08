import { describe, expect, it } from 'vitest';
import {
  evaluateSpecAutoApprove,
  isDesignOutputsWritePath,
  isSpecAllowlistedCommand,
  isSpecsWritePath,
} from './spec-auto-approve.js';

describe('isSpecsWritePath', () => {
  it('accepts specs tree only', () => {
    expect(isSpecsWritePath('specs/features/FEAT-1/01-Context.md')).toBe(true);
    expect(isSpecsWritePath('./specs/features/README.md')).toBe(true);
    expect(isSpecsWritePath('src/app.ts')).toBe(false);
    expect(isSpecsWritePath('clicknchef-rn/App.tsx')).toBe(false);
  });
});

describe('isSpecAllowlistedCommand', () => {
  it('allows brain sync scripts only', () => {
    expect(isSpecAllowlistedCommand(['./brain/_generators/sync_brain.sh'])).toBe(true);
    expect(
      isSpecAllowlistedCommand(['python3', 'brain/_generators/generate_feature_notes.py']),
    ).toBe(true);
    expect(isSpecAllowlistedCommand(['pnpm', 'test'])).toBe(false);
    expect(isSpecAllowlistedCommand(['rm', '-rf', 'specs'])).toBe(false);
  });
});

describe('evaluateSpecAutoApprove', () => {
  it('auto-approves read-only ops dig-ins for jarvis and stats', () => {
    expect(
      evaluateSpecAutoApprove('jarvis', 'mongo_query', {
        action: 'find',
        collection: 'bookings',
        sort: { createdAt: -1 },
        limit: 1,
      }).kind,
    ).toBe('auto_approve');
    expect(
      evaluateSpecAutoApprove('stats', 'mongo_schema', {
        action: 'sample',
        collection: 'users',
      }).kind,
    ).toBe('auto_approve');
    expect(
      evaluateSpecAutoApprove('jarvis', 'cloudwatch_logs', {
        action: 'filter',
        logGroup: 'api',
      }).kind,
    ).toBe('auto_approve');
    // Other agents still hit the UI gate for the same tools.
    expect(
      evaluateSpecAutoApprove('coding', 'mongo_query', {
        action: 'find',
        collection: 'bookings',
        limit: 1,
      }).kind,
    ).toBe('pass');
  });

  it('auto-approves stats_collect for the stats agent', () => {
    expect(evaluateSpecAutoApprove('stats', 'stats_collect', {}).kind).toBe('auto_approve');
  });

  it('auto-approves open_urls for jarvis/web with https pages', () => {
    expect(
      evaluateSpecAutoApprove('web', 'open_urls', {
        urls: ['https://example.com/a', 'https://example.com/b'],
      }).kind,
    ).toBe('auto_approve');
    expect(
      evaluateSpecAutoApprove('jarvis', 'open_urls', {
        urls: ['http://example.com/a'],
      }).kind,
    ).toBe('deny');
  });

  it('auto-approves sticky proposal saves for jarvis and denies bad paths', () => {
    expect(
      evaluateSpecAutoApprove('jarvis', 'save_result_panel', {
        name: 'experiences',
        saveAll: true,
      }).kind,
    ).toBe('auto_approve');
    expect(
      evaluateSpecAutoApprove('jarvis', 'save_result_panel', {
        path: 'docs/proposals/design-outputs/review.md',
      }).kind,
    ).toBe('auto_approve');
    expect(
      evaluateSpecAutoApprove('jarvis', 'save_result_panel', {
        path: 'src/main.ts',
      }).kind,
    ).toBe('deny');
    expect(isDesignOutputsWritePath('proposals/design-outputs/x.md')).toBe(true);
    expect(isDesignOutputsWritePath('specs/proposals/design-outputs/x.html')).toBe(true);
    expect(isDesignOutputsWritePath('specs/proposals/experiences/flow.html')).toBe(true);
    expect(isDesignOutputsWritePath('specs/proposals/experiences/proposal.md')).toBe(true);
    expect(isDesignOutputsWritePath('docs/proposals/experiences/notes.md')).toBe(true);
    expect(isDesignOutputsWritePath('src/x.md')).toBe(false);
    expect(isDesignOutputsWritePath('specs/features/FEAT-1/01-Context.md')).toBe(false);
  });

  it('auto-approves specs writes for coding (async jobs)', () => {
    expect(
      evaluateSpecAutoApprove('coding', 'write_patch', { path: 'specs/x.md' }).kind,
    ).toBe('auto_approve');
  });

  it('passes coding writes outside specs to the UI gate', () => {
    expect(
      evaluateSpecAutoApprove('coding', 'write_patch', { path: 'src/main.ts' }).kind,
    ).toBe('pass');
  });

  it('auto-approves FEAT folder renames for coding', () => {
    const d = evaluateSpecAutoApprove('coding', 'rename_path', {
      from: 'specs/features/FEAT-115-old',
      to: 'specs/features/FEAT-109-old',
    });
    expect(d.kind).toBe('auto_approve');
  });

  it('auto-approves specs writes for spec agent', () => {
    const d = evaluateSpecAutoApprove('spec', 'write_patch', {
      path: 'specs/features/FEAT-1/01-Context.md',
      create: true,
    });
    expect(d.kind).toBe('auto_approve');
  });

  it('denies non-specs writes for spec agent', () => {
    const d = evaluateSpecAutoApprove('spec', 'write_patch', { path: 'src/main.ts' });
    expect(d.kind).toBe('deny');
  });

  it('auto-approves allowlisted brain sync', () => {
    const d = evaluateSpecAutoApprove('spec', 'run_command', {
      argv: ['./brain/_generators/sync_brain.sh'],
    });
    expect(d.kind).toBe('auto_approve');
  });

  it('denies other commands for spec agent', () => {
    const d = evaluateSpecAutoApprove('spec', 'run_command', {
      argv: ['git', 'status'],
    });
    expect(d.kind).toBe('deny');
  });
});
