import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Point every store at a throwaway data directory for the whole test run.
 *
 * The brain index and persistent memory both live under Jarvis's real data
 * directory (`~/Library/Application Support/Jarvis` on macOS). Any test that
 * starts a core or opens a store writes there unless redirected — which it did:
 * a review found 66 stray SQLite files accumulated in the developer's own
 * folder, one per temp project, plus lock contention on the shared global
 * database.
 *
 * Doing this per test file was the previous approach and it only lasted until
 * the next file forgot. Setting it once here makes forgetting impossible.
 */
const dir = mkdtempSync(path.join(tmpdir(), 'jarvis-test-data-'));
process.env['JARVIS_DATA_DIR'] = dir;

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
