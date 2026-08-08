import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { JarvisEvent, Project, Session } from '@jarvis/contracts';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { canonicalizeRoot, isSandboxError } from '@jarvis/project-sandbox';
import type { CoreStore } from './store.js';
import { rememberProjectRecent } from './project/browse.js';

export interface SelectProjectResult {
  project: Project;
  session: Session;
  events: JarvisEvent[];
}

export async function selectProject(
  store: CoreStore,
  userPath: string,
): Promise<SelectProjectResult> {
  let rootPath: string;
  try {
    rootPath = await canonicalizeRoot(userPath);
  } catch (err: unknown) {
    if (isSandboxError(err)) {
      store.appendAudit({
        actor: 'system',
        category: 'security',
        summary: `Rejected project root: ${err.message}`,
        data: { code: err.code },
      });
    }
    throw err;
  }

  const displayName = path.basename(rootPath) || rootPath;
  const now = new Date().toISOString();
  const project = ProjectSchema.parse({
    id: randomUUID(),
    displayName,
    rootPath,
    selectedAt: now,
  });
  const session = SessionSchema.parse({
    id: randomUUID(),
    projectId: project.id,
    startedAt: now,
    status: 'active',
  });

  try {
    const { flushSessionEpisodicToMemory } = await import('./session-wm/flush.js');
    await flushSessionEpisodicToMemory(store);
  } catch {
    // non-fatal
  }

  store.setProject(project, session);
  void rememberProjectRecent(rootPath, displayName).catch(() => undefined);

  const events: JarvisEvent[] = [
    { type: 'project.selected', project },
    { type: 'session.started', session },
  ];
  const audit = store.appendAudit({
    sessionId: session.id,
    actor: 'user',
    category: 'project',
    summary: `Selected project ${displayName}`,
    data: { projectId: project.id, rootPath },
  });
  events.push({ type: 'audit.logged', entry: audit });

  return { project, session, events };
}
