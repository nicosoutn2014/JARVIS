import { randomUUID } from 'node:crypto';
import type {
  PermissionReceipt,
  PermissionRequest,
  PermissionRequestStatus,
} from '@jarvis/contracts';
import { PermissionReceiptSchema, PermissionRequestSchema } from '@jarvis/contracts';
import type { EvaluationResult } from './evaluate.js';
import { receiptCovers } from './evaluate.js';

export type PermissionDecision = 'approve_once' | 'approve_session' | 'reject' | 'cancel';

export interface ResolveOutcome {
  request: PermissionRequest;
  receipt?: PermissionReceipt;
  decision: PermissionDecision | 'expired';
}

interface Waiter {
  resolve: (outcome: ResolveOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_WAIT_MS = 5 * 60 * 1000;

export interface PermissionEngine {
  createRequest(options: {
    sessionId: string;
    projectId: string;
    evaluation: EvaluationResult;
    preview?: string;
    waitTimeoutMs?: number;
  }): { request: PermissionRequest; wait: Promise<ResolveOutcome> };
  resolveRequest(options: {
    requestId: string;
    decision: PermissionDecision;
    sessionId: string;
  }): ResolveOutcome;
  pending(): PermissionRequest[];
  findCoveringReceipt(sessionId: string, scopes: string[]): PermissionReceipt | undefined;
  clearSession(sessionId: string): void;
}

export function createPermissionEngine(): PermissionEngine {
  const requests = new Map<string, PermissionRequest>();
  const receipts: PermissionReceipt[] = [];
  const waiters = new Map<string, Waiter>();

  function expireRequest(id: string): void {
    const req = requests.get(id);
    if (!req || req.status !== 'pending') return;
    const expired: PermissionRequest = { ...req, status: 'expired' };
    requests.set(id, expired);
    const waiter = waiters.get(id);
    if (waiter) {
      clearTimeout(waiter.timer);
      waiters.delete(id);
      waiter.resolve({ request: expired, decision: 'expired' });
    }
  }

  function findCoveringReceipt(sessionId: string, scopes: string[]): PermissionReceipt | undefined {
    const now = Date.now();
    for (let i = receipts.length - 1; i >= 0; i--) {
      const r = receipts[i]!;
      if (r.sessionId !== sessionId) continue;
      if (r.expiresAt !== 'session-end' && Date.parse(r.expiresAt) < now) continue;
      if (receiptCovers(r.scope, scopes)) return r;
    }
    return undefined;
  }

  const engine: PermissionEngine = {
    createRequest(options) {
      const { evaluation } = options;
      if (evaluation.denied || evaluation.level === 4) {
        throw new Error(evaluation.denied ?? 'Action denied by default');
      }
      if (evaluation.level === 0) {
        throw new Error('Level 0 actions do not create permission requests');
      }

      const covering = findCoveringReceipt(options.sessionId, evaluation.scope);
      if (covering) {
        const request = PermissionRequestSchema.parse({
          id: randomUUID(),
          sessionId: options.sessionId,
          projectId: options.projectId,
          actionSummary: evaluation.actionSummary,
          scope: evaluation.scope,
          level: evaluation.level,
          reversible: evaluation.reversible,
          affected: evaluation.affected,
          expiresAt: 'session-end',
          status: 'approved',
          requestedAt: new Date().toISOString(),
          ...(options.preview !== undefined ? { preview: options.preview } : {}),
        });
        requests.set(request.id, request);
        return {
          request,
          wait: Promise.resolve({
            request,
            receipt: covering,
            decision: 'approve_session' as const,
          }),
        };
      }

      const request = PermissionRequestSchema.parse({
        id: randomUUID(),
        sessionId: options.sessionId,
        projectId: options.projectId,
        actionSummary: evaluation.actionSummary,
        scope: evaluation.scope,
        level: evaluation.level,
        reversible: evaluation.reversible,
        affected: evaluation.affected,
        expiresAt: 'session-end',
        status: 'pending',
        requestedAt: new Date().toISOString(),
        ...(options.preview !== undefined ? { preview: options.preview } : {}),
      });
      requests.set(request.id, request);

      const wait = new Promise<ResolveOutcome>((resolve) => {
        const timer = setTimeout(
          () => expireRequest(request.id),
          options.waitTimeoutMs ?? DEFAULT_WAIT_MS,
        );
        waiters.set(request.id, { resolve, timer });
      });

      return { request, wait };
    },

    resolveRequest(options) {
      const req = requests.get(options.requestId);
      if (!req) throw new Error('Unknown permission request');
      if (req.sessionId !== options.sessionId) throw new Error('Session mismatch');
      if (req.status !== 'pending') throw new Error(`Request is already ${req.status}`);

      const statusMap: Record<PermissionDecision, PermissionRequestStatus> = {
        approve_once: 'approved',
        approve_session: 'approved',
        reject: 'rejected',
        cancel: 'cancelled',
      };
      const updated: PermissionRequest = { ...req, status: statusMap[options.decision] };
      requests.set(req.id, updated);

      let receipt: PermissionReceipt | undefined;
      if (options.decision === 'approve_once' || options.decision === 'approve_session') {
        receipt = PermissionReceiptSchema.parse({
          id: randomUUID(),
          requestId: req.id,
          sessionId: req.sessionId,
          projectId: req.projectId,
          scope: options.decision === 'approve_session' ? broadenScopes(req.scope) : req.scope,
          expiresAt: 'session-end',
          approvedBy: 'user',
          createdAt: new Date().toISOString(),
        });
        if (options.decision === 'approve_session') {
          receipts.push(receipt);
        }
      }

      const waiter = waiters.get(req.id);
      if (waiter) {
        clearTimeout(waiter.timer);
        waiters.delete(req.id);
        waiter.resolve({
          request: updated,
          ...(receipt !== undefined ? { receipt } : {}),
          decision: options.decision,
        });
      }

      return {
        request: updated,
        ...(receipt !== undefined ? { receipt } : {}),
        decision: options.decision,
      };
    },

    pending() {
      return [...requests.values()].filter((r) => r.status === 'pending');
    },

    findCoveringReceipt,

    clearSession(sessionId) {
      for (const [id, req] of [...requests.entries()]) {
        if (req.sessionId === sessionId) {
          if (req.status === 'pending') expireRequest(id);
          requests.delete(id);
        }
      }
      for (let i = receipts.length - 1; i >= 0; i--) {
        if (receipts[i]!.sessionId === sessionId) receipts.splice(i, 1);
      }
    },
  };

  return engine;
}

/**
 * Widen a one-off scope so a session approval covers sibling work:
 * - nested file → parent directory (`write:src/a.ts` → `write:src/**`)
 * - root file keeps its exact scope (never silently grant the whole project)
 * - one public browse/open URL → all http(s) of that kind for the session
 *   (`browser:https://a.com/x` → `browser:https://**`)
 */
function broadenScopes(scopes: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (s: string): void => {
    if (seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };

  for (const s of scopes) {
    if (s.startsWith('write:') && !s.includes('*')) {
      const path = s.slice('write:'.length);
      const slash = path.lastIndexOf('/');
      if (slash > 0) {
        add(`write:${path.slice(0, slash)}/**`);
        continue;
      }
      add(s);
      continue;
    }
    if (s.startsWith('exec:')) {
      const parts = s.slice('exec:'.length).split(' ');
      if (parts.length >= 2) {
        add(`exec:${parts[0]} ${parts[1]}`);
        continue;
      }
      add(s);
      continue;
    }
    // Playwright research: one "approve for session" = browse any public http(s).
    if (s.startsWith('browser:open:')) {
      const url = s.slice('browser:open:'.length);
      if (url.startsWith('https://')) add('browser:open:https://**');
      else if (url.startsWith('http://')) add('browser:open:http://**');
      else add(s);
      continue;
    }
    if (s.startsWith('browser:') && s !== 'browser:denied') {
      const url = s.slice('browser:'.length);
      if (url.startsWith('https://')) add('browser:https://**');
      else if (url.startsWith('http://')) add('browser:http://**');
      else add(s);
      continue;
    }
    add(s);
  }
  return out;
}
