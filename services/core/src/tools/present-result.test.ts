import { describe, expect, it, vi } from 'vitest';
import { ProjectSchema } from '@jarvis/contracts';
import { emitResultPanelEvent, presentResultTool } from './present-result.js';
import type { CoreStore } from '../store.js';

const now = new Date().toISOString();
const project = ProjectSchema.parse({
  id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
  displayName: 'fixture',
  rootPath: '/tmp/jarvis-present-fixture',
  createdAt: now,
  selectedAt: now,
});

describe('present_result tool', () => {
  it('emits result.panel via onEvent when available (not store)', async () => {
    const emitEvent = vi.fn();
    const onEvent = vi.fn();
    const pushSessionResultPanel = vi.fn();
    const clearSessionResultPanels = vi.fn();
    const ctx = {
      project,
      sessionId: 's1',
      store: {
        emitEvent,
        pushSessionResultPanel,
        clearSessionResultPanels,
      } as unknown as CoreStore,
      signal: AbortSignal.timeout(5_000),
      onEvent,
    };

    const shown = await presentResultTool.execute(
      {
        action: 'show',
        panel: {
          kind: 'table',
          title: 'Sample',
          columns: ['A', 'B'],
          rows: [['1', '2']],
        },
      },
      ctx,
    );
    expect(shown.ok).toBe(true);
    expect(pushSessionResultPanel).toHaveBeenCalled();
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'result.panel',
        panel: expect.objectContaining({ kind: 'table', title: 'Sample' }),
      }),
    );
    expect(emitEvent).not.toHaveBeenCalled();

    const cleared = await presentResultTool.execute({ action: 'clear' }, ctx);
    expect(cleared.ok).toBe(true);
    expect(clearSessionResultPanels).toHaveBeenCalled();
    expect(onEvent).toHaveBeenCalledWith({ type: 'result.panel.clear' });
    expect(emitEvent).not.toHaveBeenCalled();
  });

  it('falls back to store.emitEvent when onEvent is absent', async () => {
    const emitEvent = vi.fn();
    const pushSessionResultPanel = vi.fn();
    await presentResultTool.execute(
      {
        action: 'show',
        panel: {
          kind: 'table',
          title: 'Offline',
          columns: ['X'],
          rows: [['1']],
        },
      },
      {
        project,
        sessionId: 's1',
        store: {
          emitEvent,
          pushSessionResultPanel,
          clearSessionResultPanels: vi.fn(),
        } as unknown as CoreStore,
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'result.panel', panel: expect.objectContaining({ title: 'Offline' }) }),
    );
  });

  it('rejects show without panel', async () => {
    const emitEvent = vi.fn();
    const onEvent = vi.fn();
    const out = await presentResultTool.execute(
      { action: 'show' },
      {
        project,
        sessionId: 's1',
        store: {
          emitEvent,
          pushSessionResultPanel: vi.fn(),
          clearSessionResultPanels: vi.fn(),
        } as unknown as CoreStore,
        signal: AbortSignal.timeout(5_000),
        onEvent,
      },
    );
    expect(out.ok).toBe(false);
    expect(out.error).toBe('panel_required');
    expect(emitEvent).not.toHaveBeenCalled();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('emitResultPanelEvent never dual-fires', () => {
    const emitEvent = vi.fn();
    const onEvent = vi.fn();
    emitResultPanelEvent(
      {
        project,
        sessionId: 's1',
        store: { emitEvent } as unknown as CoreStore,
        signal: AbortSignal.timeout(5_000),
        onEvent,
      },
      { type: 'result.panel.clear' },
    );
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(emitEvent).not.toHaveBeenCalled();
  });
});
