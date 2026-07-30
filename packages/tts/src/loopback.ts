/**
 * TTS must never be pointed at a non-loopback host. Even though Kokoro is the
 * default local synthesizer, a misconfigured baseUrl would reintroduce the
 * exact egress ADR 0006 removed. Reject before any bytes leave the process.
 */

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function assertLoopbackBaseUrl(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(`Invalid TTS baseUrl: ${baseUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`TTS baseUrl must be http(s), got ${url.protocol}`);
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      `TTS baseUrl must be loopback (127.0.0.1 / localhost / ::1), got ${url.hostname}`,
    );
  }
  return url;
}
