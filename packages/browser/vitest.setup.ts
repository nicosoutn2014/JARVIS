import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'jarvis-browser-test-data-'));
process.env['JARVIS_DATA_DIR'] = dir;
process.env['JARVIS_BROWSER_MOCK'] = '1';

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
