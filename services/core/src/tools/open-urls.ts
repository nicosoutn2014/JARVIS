import { spawn } from 'node:child_process';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { assertPublicHttpUrl } from '@jarvis/browser';
import type { RegisteredTool } from './types.js';

/** Hard cap — open only the top relevant pages, not every research hit. */
const MAX_URLS = 3;

export type UrlOpener = (url: string) => Promise<void>;

export const OpenUrlsInputSchema = z.object({
  urls: z
    .array(z.string().url().max(2_000))
    .min(1)
    .max(MAX_URLS)
    .describe('Public http(s) URLs to open in the user default browser (max 3, most relevant).'),
  /** Optional short labels parallel to urls (for spoken confirm / audit). */
  titles: z.array(z.string().min(1).max(120)).max(MAX_URLS).optional(),
});

export const OpenUrlsOutputSchema = z.object({
  ok: z.boolean(),
  opened: z.array(z.string()).optional(),
  failed: z
    .array(z.object({ url: z.string(), error: z.string() }))
    .optional(),
  spokenHint: z.string().optional(),
  error: z.string().optional(),
});

export const openUrlsDeclaration: ToolDeclaration = {
  name: 'open_urls',
  description:
    'Open one or more public http(s) pages in the user DEFAULT browser (Safari/Chrome/etc). ' +
    'Use after web research when they asked to see / open pages (news, articles, docs). ' +
    'Max 3 URLs (pick the most relevant). Never put secrets, tokens, private hosts, or project paths in URLs. ' +
    'Does not embed in the Result HUD — launches real browser windows/tabs.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 4_000,
};

/** Reject credentials, non-http(s), and obvious local/loopback targets. */
export function assertSafeOpenUrl(raw: string): URL {
  const url = assertPublicHttpUrl(raw);
  const host = url.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local / loopback URLs are not allowed');
  }
  // Block common private IPv4 ranges.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const parts = host.split('.').map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) {
      throw new Error('Private network URLs are not allowed');
    }
  }
  return url;
}

function spawnDetached(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
    });
    child.once('error', reject);
    // Don't wait for browser exit — just that spawn succeeded.
    child.unref();
    // Give the OS a tick to surface immediate spawn failures.
    setTimeout(() => resolve(), 50);
  });
}

export async function defaultOpenUrl(url: string): Promise<void> {
  if (process.platform === 'darwin') {
    await spawnDetached('open', [url]);
    return;
  }
  if (process.platform === 'win32') {
    await spawnDetached('cmd', ['/c', 'start', '', url]);
    return;
  }
  await spawnDetached('xdg-open', [url]);
}

export function previewOpenUrls(input: unknown): string | undefined {
  const parsed = OpenUrlsInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const lines = parsed.data.urls.map((u, i) => {
    const title = parsed.data.titles?.[i];
    return title ? `  ${String(i + 1)}. ${title} — ${u}` : `  ${String(i + 1)}. ${u}`;
  });
  return [`open_urls → default browser (${String(parsed.data.urls.length)} page(s))`, ...lines].join(
    '\n',
  );
}

export function createOpenUrlsTool(openUrl: UrlOpener = defaultOpenUrl): RegisteredTool<
  typeof OpenUrlsInputSchema,
  typeof OpenUrlsOutputSchema
> {
  return {
    declaration: openUrlsDeclaration,
    inputSchema: OpenUrlsInputSchema,
    outputSchema: OpenUrlsOutputSchema,
    async execute(input, ctx) {
      const opened: string[] = [];
      const failed: Array<{ url: string; error: string }> = [];

      for (let i = 0; i < input.urls.length; i++) {
        const raw = input.urls[i]!;
        try {
          const url = assertSafeOpenUrl(raw);
          await openUrl(url.toString());
          opened.push(url.toString());
          // Brief stagger so the browser registers distinct navigations.
          if (i < input.urls.length - 1) {
            await new Promise((r) => setTimeout(r, 120));
          }
        } catch (err: unknown) {
          failed.push({
            url: raw,
            error: err instanceof Error ? err.message : 'open_failed',
          });
        }
      }

      ctx.store.appendAudit({
        sessionId: ctx.sessionId,
        actor: 'jarvis',
        category: 'tool',
        summary: `open_urls: ${String(opened.length)} opened`,
        data: { opened, failed, titles: input.titles ?? [] },
      });

      if (opened.length === 0) {
        return {
          ok: false,
          opened,
          failed,
          error: failed[0]?.error ?? 'open_failed',
          spokenHint: 'I could not open those pages in your browser.',
        };
      }

      const hint =
        opened.length === 1
          ? 'Opened that page in your browser.'
          : `Opened ${String(opened.length)} pages in your browser.`;

      return {
        ok: true,
        opened,
        ...(failed.length > 0 ? { failed } : {}),
        spokenHint: hint,
      };
    },
  };
}

export const openUrlsTool = createOpenUrlsTool();
