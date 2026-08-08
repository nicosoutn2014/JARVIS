/** Skip an explicit refresh when a snapshot was collected within this window. */
export const FRESH_SNAPSHOT_MS = 10 * 60 * 1000;

/**
 * Whether collectors should run for a refresh-style ask.
 * Missing / unparseable `collectedAt` → collect. Fresh snapshot → skip.
 */
export function shouldCollectForRefresh(
  collectedAt: string | undefined,
  nowMs = Date.now(),
  freshMs = FRESH_SNAPSHOT_MS,
): boolean {
  if (!collectedAt) return true;
  const at = Date.parse(collectedAt);
  if (!Number.isFinite(at)) return true;
  return nowMs - at > freshMs;
}
