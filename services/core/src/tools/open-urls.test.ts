import { describe, expect, it, vi } from 'vitest';
import { ProjectSchema } from '@jarvis/contracts';
import {
  assertSafeOpenUrl,
  createOpenUrlsTool,
  previewOpenUrls,
} from './open-urls.js';
import type { CoreStore } from '../store.js';

const now = new Date().toISOString();

function makeCtx() {
  return {
    project: ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: '/tmp/jarvis-open-urls',
      createdAt: now,
      selectedAt: now,
    }),
    sessionId: 's1',
    store: {
      appendAudit: vi.fn(),
      emitEvent: vi.fn(),
    } as unknown as CoreStore,
    signal: AbortSignal.timeout(5_000),
  };
}

describe('assertSafeOpenUrl', () => {
  it('accepts public https', () => {
    expect(assertSafeOpenUrl('https://www.lanacion.com.ar/').hostname).toBe(
      'www.lanacion.com.ar',
    );
  });

  it('rejects localhost and private IPs', () => {
    expect(() => assertSafeOpenUrl('http://localhost:3000')).toThrow(/Local/);
    expect(() => assertSafeOpenUrl('http://192.168.1.1/')).toThrow(/Private/);
    expect(() => assertSafeOpenUrl('http://user:pass@example.com/')).toThrow(/credentials/);
  });
});

describe('open_urls tool', () => {
  it('opens each validated URL via the opener', async () => {
    const opened: string[] = [];
    const tool = createOpenUrlsTool(async (url) => {
      opened.push(url);
    });
    const out = await tool.execute(
      {
        urls: [
          'https://example.com/a',
          'https://example.com/b',
        ],
        titles: ['A', 'B'],
      },
      makeCtx(),
    );
    expect(out.ok).toBe(true);
    expect(opened).toEqual(['https://example.com/a', 'https://example.com/b']);
    expect(out.spokenHint).toMatch(/2 pages/);
  });

  it('reports partial failures', async () => {
    const tool = createOpenUrlsTool(async (url) => {
      if (url.includes('bad')) throw new Error('boom');
    });
    const out = await tool.execute(
      {
        urls: ['https://example.com/ok', 'https://example.com/bad'],
      },
      makeCtx(),
    );
    expect(out.ok).toBe(true);
    expect(out.opened).toEqual(['https://example.com/ok']);
    expect(out.failed?.[0]?.url).toContain('bad');
  });

  it('rejects more than 3 URLs at the schema boundary', () => {
    const tool = createOpenUrlsTool(async () => undefined);
    const parsed = tool.inputSchema.safeParse({
      urls: [
        'https://example.com/1',
        'https://example.com/2',
        'https://example.com/3',
        'https://example.com/4',
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it('previews cleanly', () => {
    expect(
      previewOpenUrls({
        urls: ['https://example.com/x'],
        titles: ['Example'],
      }),
    ).toMatch(/Example — https:\/\/example.com\/x/);
  });
});
