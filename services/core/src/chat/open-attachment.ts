import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { StoredAttachment } from './attachment-codec.js';

export function safeAttachmentFilename(name: string): string {
  const base = name.split(/[/\\]/).pop()?.trim() || 'attachment';
  const cleaned = base.replace(/[^\w.\-]+/g, '_').replace(/^\.+/, '').slice(0, 120);
  return cleaned || 'attachment';
}

export function tempPathForAttachment(id: string, name: string, destDir = os.tmpdir()): string {
  return path.join(destDir, `jarvis-att-${id.slice(0, 8)}-${safeAttachmentFilename(name)}`);
}

export async function materializeAttachment(
  item: StoredAttachment,
  destDir = os.tmpdir(),
): Promise<string> {
  const dest = tempPathForAttachment(item.ref.id, item.ref.name, destDir);
  await writeFile(dest, gunzipSync(item.gzip));
  return dest;
}

export async function openAttachmentWithSystem(item: StoredAttachment): Promise<string> {
  const dest = await materializeAttachment(item);
  await openPath(dest);
  return dest;
}

function openPath(dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onDone = (err: Error | null): void => {
      if (err) reject(err);
      else resolve();
    };
    if (process.platform === 'darwin') {
      execFile('open', [dest], onDone);
      return;
    }
    if (process.platform === 'win32') {
      execFile('cmd', ['/c', 'start', '', dest], { windowsHide: true }, onDone);
      return;
    }
    execFile('xdg-open', [dest], onDone);
  });
}
