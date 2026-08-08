import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { BrowserAction, BrowserPageSnapshot } from '@jarvis/contracts';
import type { BrowserDriver, ResearchDriverResult, ResearchOptions } from './types.js';
import { assertPublicHttpUrl } from './types.js';

/**
 * Real Chromium driver. Loaded only via dynamic import from runBrowserSession.
 * Uses a fresh isolated context — never the user's personal Chrome profile.
 */
export async function createPlaywrightDriver(): Promise<BrowserDriver> {
  let pw;
  try {
    pw = await import('playwright');
  } catch {
    throw new Error('playwright package is not installed');
  }

  return {
    id: 'playwright',
    async research(options: ResearchOptions): Promise<ResearchDriverResult> {
      const startUrl = assertPublicHttpUrl(options.url);
      const headed = options.headed === true;
      const maxPages = Math.min(options.maxPages ?? 3, 5);
      const timeoutMs = options.timeoutMs ?? 60_000;

      let browser;
      try {
        browser = await pw.chromium.launch({
          headless: !headed,
          // No channel: bundled Chromium, not the user's Chrome install.
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/Executable doesn't exist|chromium_headless_shell|playwright install/i.test(msg)) {
          throw new Error(
            'Playwright Chromium is not installed. Run once: ' +
              'pnpm --filter @jarvis/browser exec playwright install chromium',
          );
        }
        throw err;
      }

      const actions: BrowserAction[] = [];
      const pages: BrowserPageSnapshot[] = [];
      const urlsVisited: string[] = [];
      const screenshotPaths: string[] = [];
      const now = (): string => new Date().toISOString();

      const context = await browser.newContext({
        acceptDownloads: false,
        javaScriptEnabled: true,
        bypassCSP: false,
        // Isolated storage — empty cookies/localStorage.
        viewport: { width: 1280, height: 720 },
      });

      // Cap pages in this context.
      context.on('page', (p) => {
        if (context.pages().length > maxPages) {
          void p.close().catch(() => undefined);
        }
      });

      const page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);

      const onAbort = (): void => {
        void browser.close().catch(() => undefined);
      };
      options.signal?.addEventListener('abort', onAbort);

      try {
        if (options.signal?.aborted) throw new Error('cancelled');

        await page.goto(startUrl.toString(), { waitUntil: 'domcontentloaded', timeout: timeoutMs });
        urlsVisited.push(page.url());
        actions.push({
          type: 'navigate',
          at: now(),
          detail: `GET ${page.url()}`,
          url: page.url(),
        });

        const extract = async (): Promise<void> => {
          const title = await page.title();
          // Prefer main/article text; fall back to body. Cap length.
          const text = await page.evaluate(`(() => {
            const root =
              document.querySelector('main') ??
              document.querySelector('article') ??
              document.body;
            return (root?.innerText ?? '').slice(0, 40000);
          })()`);
          const textStr = typeof text === 'string' ? text : String(text);
          actions.push({
            type: 'extract',
            at: now(),
            detail: `extracted ${String(textStr.length)} chars`,
            url: page.url(),
          });
          pages.push({
            url: page.url(),
            title,
            text: textStr,
            untrusted: true,
          });
        };

        await extract();

        if (options.takeScreenshot && options.screenshotDir) {
          const file = path.join(options.screenshotDir, `${randomUUID()}.png`);
          await page.screenshot({ path: file, fullPage: false });
          screenshotPaths.push(file);
          actions.push({
            type: 'screenshot',
            at: now(),
            detail: file,
            url: page.url(),
          });
        }

        if (options.followLinks !== false && pages.length < maxPages) {
          const rawHrefs = await page.evaluate(`(() => {
            const out = [];
            for (const a of Array.from(document.querySelectorAll('a[href]'))) {
              const href = a.href;
              if (href) out.push(href);
              if (out.length >= 20) break;
            }
            return out;
          })()`);
          const hrefs = Array.isArray(rawHrefs)
            ? rawHrefs.filter((h): h is string => typeof h === 'string')
            : [];

          for (const href of hrefs) {
            if (pages.length >= maxPages) break;
            if (options.signal?.aborted) throw new Error('cancelled');
            let next: URL;
            try {
              next = assertPublicHttpUrl(href);
            } catch {
              actions.push({
                type: 'blocked',
                at: now(),
                detail: `refused non-http(s) link`,
                url: href,
              });
              continue;
            }
            if (next.origin !== startUrl.origin) {
              actions.push({
                type: 'blocked',
                at: now(),
                detail: 'refused cross-origin link (public research stays same-origin)',
                url: href,
              });
              continue;
            }
            // Skip obvious auth flows — authenticated workflows disabled.
            if (/login|signin|signup|oauth|auth|account\/login/i.test(next.pathname)) {
              actions.push({
                type: 'blocked',
                at: now(),
                detail: 'refused auth/login path (authenticated workflows disabled)',
                url: href,
              });
              continue;
            }

            await page.goto(next.toString(), {
              waitUntil: 'domcontentloaded',
              timeout: timeoutMs,
            });
            urlsVisited.push(page.url());
            actions.push({
              type: 'navigate',
              at: now(),
              detail: `GET ${page.url()}`,
              url: page.url(),
            });
            await extract();
          }
        }

        return { urlsVisited, actions, pages, screenshotPaths };
      } finally {
        options.signal?.removeEventListener('abort', onAbort);
        await context.close().catch(() => undefined);
        await browser.close().catch(() => undefined);
      }
    },
  };
}
