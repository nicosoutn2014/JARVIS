import { describe, expect, it } from 'vitest';
import {
  evaluateSpecAutoApprove,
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
