import { describe, expect, it } from 'vitest';
import { runOpsBriefRitual } from './ops-brief-ritual.js';
import type { CoreStore } from '../store.js';
import { LOBBY_PROJECT_ID } from '../project/lobby.js';

describe('runOpsBriefRitual', () => {
  it('skips when no real project is mounted', async () => {
    const store = {
      project: { id: LOBBY_PROJECT_ID },
      stats: {},
      ensureSession: () => ({ id: 's1' }),
    } as unknown as CoreStore;
    const out = await runOpsBriefRitual({ store, unsolicited: true });
    expect(out.skipped).toBe(true);
    expect(out.skipReason).toBe('no_project');
  });

  it('skips when stats runtime is missing', async () => {
    const store = {
      project: { id: 'p1', displayName: 'X', rootPath: '/tmp/x' },
      stats: undefined,
      ensureSession: () => ({ id: 's1' }),
    } as unknown as CoreStore;
    const out = await runOpsBriefRitual({ store, unsolicited: true });
    expect(out.skipped).toBe(true);
    expect(out.skipReason).toBe('no_stats');
  });
});
