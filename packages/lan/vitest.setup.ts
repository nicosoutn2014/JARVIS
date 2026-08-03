import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'jarvis-lan-test-data-'));
process.env['JARVIS_DATA_DIR'] = dir;

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
