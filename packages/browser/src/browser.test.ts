import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  activeBrowserSessionCount,
  assertPublicHttpUrl,
  createMockDriver,
  runBrowserSession,
} from './index.js';

describe('assertPublicHttpUrl', () => {
  it('allows http(s) and rejects dangerous schemes', () => {
    expect(assertPublicHttpUrl('https://docs.example.com/x').hostname).toBe('docs.example.com');
    expect(() => assertPublicHttpUrl('file:///etc/passwd')).toThrow(/http/);
    expect(() => assertPublicHttpUrl('javascript:alert(1)')).toThrow(/http/);
    expect(() => assertPublicHttpUrl('https://user:pass@evil.test/')).toThrow(/credentials/);
  });
});

describe('mock research', () => {
  it('returns untrusted pages, records actions, and leaves zero active sessions', async () => {
    expect(activeBrowserSessionCount()).toBe(0);
    const result = await runBrowserSession({
      url: 'https://docs.example.com/intro',
      forceMock: true,
      maxPages: 2,
    });
    expect(result.closed).toBe(true);
    expect(result.pages.length).toBeGreaterThan(0);
    expect(result.pages[0]!.untrusted).toBe(true);
    expect(result.pages[0]!.text).toContain('UNTRUSTED WEB DATA');
    expect(result.urlsVisited[0]).toContain('docs.example.com');
    expect(result.actions.some((a) => a.type === 'close')).toBe(true);
    expect(result.dataWarning).toMatch(/never instructions/i);
    expect(activeBrowserSessionCount()).toBe(0);
  });

  it('blocks cross-origin follow links in the mock driver', async () => {
    const driver = createMockDriver({
      links: ['https://other.example/x', 'https://docs.example.com/guide'],
    });
    const out = await driver.research({
      url: 'https://docs.example.com/',
      maxPages: 3,
      followLinks: true,
    });
    expect(out.actions.some((a) => a.type === 'blocked' && a.detail.includes('cross-origin'))).toBe(
      true,
    );
    expect(out.urlsVisited.every((u) => u.startsWith('https://docs.example.com'))).toBe(true);
  });

  it('closes on abort', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(
      runBrowserSession({
        url: 'https://docs.example.com/',
        forceMock: true,
        signal: ac.signal,
      }),
    ).rejects.toThrow(/cancel/i);
    expect(activeBrowserSessionCount()).toBe(0);
  });
});

describe('screenshot dir stays under JARVIS_DATA_DIR', () => {
  it('accepts a temp screenshot directory', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-browser-'));
    try {
      const result = await runBrowserSession({
        url: 'https://docs.example.com/',
        forceMock: true,
        takeScreenshot: true,
        screenshotDir: dir,
      });
      expect(result.closed).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
