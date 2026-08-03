import { BROWSER_DATA_WARNING, type BrowserAction, type BrowserPageSnapshot } from '@jarvis/contracts';

export interface ResearchOptions {
  url: string;
  headed?: boolean;
  maxPages?: number;
  timeoutMs?: number;
  takeScreenshot?: boolean;
  screenshotDir?: string;
  signal?: AbortSignal;
  /** Follow same-origin documentation links (public research only). */
  followLinks?: boolean;
}

export interface ResearchDriverResult {
  urlsVisited: string[];
  actions: BrowserAction[];
  pages: BrowserPageSnapshot[];
  screenshotPaths: string[];
}

/**
 * Pluggable driver so tests never need a real Chromium process.
 * PlaywrightDriver is loaded only when a browser_session is approved.
 */
export interface BrowserDriver {
  readonly id: string;
  research(options: ResearchOptions): Promise<ResearchDriverResult>;
}

export { BROWSER_DATA_WARNING };

/** Reject non-http(s) and obviously dangerous schemes. */
export function assertPublicHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Only http(s) URLs are allowed (got ${url.protocol})`);
  }
  if (url.username || url.password) {
    throw new Error('URLs with embedded credentials are not allowed');
  }
  return url;
}

export function rssMb(): number {
  return Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
}

export function wrapUntrustedPage(page: Omit<BrowserPageSnapshot, 'untrusted'>): BrowserPageSnapshot {
  return {
    ...page,
    untrusted: true,
    text: `${BROWSER_DATA_WARNING}\n\n---\n${page.text}`,
  };
}
