import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  BROWSER_DATA_WARNING,
  BrowserSessionResultSchema,
  type BrowserAction,
  type BrowserSessionResult,
} from '@jarvis/contracts';
import { assertPublicHttpUrl, rssMb, wrapUntrustedPage, type BrowserDriver, type ResearchOptions } from './types.js';
import { createMockDriver } from './mock-driver.js';

export interface RunBrowserSessionOptions extends ResearchOptions {
  /** Force mock (tests). Default: use Playwright when available. */
  forceMock?: boolean;
  sessionId?: string;
}

let activeSessions = 0;

/** True while any real or mock session is open — used to prove no resident browser at idle. */
export function activeBrowserSessionCount(): number {
  return activeSessions;
}

/**
 * Run a one-shot public-page research session, then guarantee teardown.
 * Playwright is dynamically imported only here — never at core startup.
 */
export async function runBrowserSession(
  options: RunBrowserSessionOptions,
): Promise<BrowserSessionResult> {
  const started = Date.now();
  const idleRssMb = rssMb();
  const sessionId = options.sessionId ?? randomUUID();
  const url = assertPublicHttpUrl(options.url);
  const headed = options.headed === true;
  const maxPages = Math.min(options.maxPages ?? 3, 5);
  const timeoutMs = Math.min(options.timeoutMs ?? 60_000, 180_000);

  activeSessions += 1;
  let driver: BrowserDriver;
  let usedPlaywright = false;

  try {
    if (options.forceMock === true || process.env['JARVIS_BROWSER_MOCK'] === '1') {
      driver = createMockDriver();
    } else {
      try {
        const { createPlaywrightDriver } = await import('./playwright-driver.js');
        driver = await createPlaywrightDriver();
        usedPlaywright = true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'playwright_unavailable';
        throw new Error(
          `Playwright unavailable (${msg}). Install with: pnpm --filter @jarvis/browser exec playwright install chromium. ` +
            `Or set JARVIS_BROWSER_MOCK=1 for a dry run.`,
        );
      }
    }

    const screenshotDir =
      options.screenshotDir ??
      path.join(process.env['JARVIS_DATA_DIR'] ?? path.join(process.cwd(), '.jarvis-data'), 'browser');
    if (options.takeScreenshot) {
      await mkdir(screenshotDir, { recursive: true });
    }

    const result = await driver.research({
      url: url.toString(),
      headed,
      maxPages,
      timeoutMs,
      takeScreenshot: options.takeScreenshot === true,
      screenshotDir,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      followLinks: options.followLinks !== false,
    });

    const activeRssMb = rssMb();
    const actions: BrowserAction[] = [
      {
        type: 'launch',
        at: new Date(started).toISOString(),
        detail: usedPlaywright
          ? `playwright chromium (${headed ? 'headed' : 'headless'}), isolated context`
          : 'mock driver (no browser process)',
      },
      ...result.actions,
      {
        type: 'close',
        at: new Date().toISOString(),
        detail: 'session closed; browser/context disposed',
      },
    ];

    return BrowserSessionResultSchema.parse({
      sessionId,
      headed,
      closed: true,
      urlsVisited: result.urlsVisited,
      actions,
      pages: result.pages.map((p) =>
        wrapUntrustedPage({
          url: p.url,
          title: p.title,
          text: p.text.replace(BROWSER_DATA_WARNING, '').replace(/^\n---\n/, '').trim(),
        }),
      ),
      screenshotPaths: result.screenshotPaths,
      dataWarning: BROWSER_DATA_WARNING,
      memory: {
        idleRssMb,
        activeRssMb,
        note: usedPlaywright
          ? 'RSS is the Node process hosting Playwright; Chromium is a separate child.'
          : 'Mock driver — no Chromium child process.',
      },
      durationMs: Date.now() - started,
    });
  } finally {
    activeSessions = Math.max(0, activeSessions - 1);
  }
}
