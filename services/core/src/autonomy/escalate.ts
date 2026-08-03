/**
 * Phase C — P0 → Spec FIX → Coding validate_only → Tech Lead ledger entry.
 */
import type { CoreStore } from '../store.js';
import { getAgentDefinition } from '../harness/registry.js';
import type { ModelProvider } from '@jarvis/model-gateway';
import type { ModelProfile } from '@jarvis/contracts';
import type { PermissionEngine } from '@jarvis/permissions';
import { extractFixIdFromText, formatFixResolvesLine } from './format.js';

export function wireAutonomyP0Escalation(options: {
  store: CoreStore;
  provider: ModelProvider;
  resolveProfile: (id: string) => ModelProfile;
  permissions?: PermissionEngine;
}): void {
  const { store } = options;
  const auto = store.autonomy;
  if (!auto) return;

  auto.scheduler.setP0Handler(async (issueId, shortId, title) => {
    const project = store.project;
    const session = store.session;
    const jobs = store.jobs;
    if (!project || !session || !jobs) return;

    const goal =
      `Write an SDD FIX under specs/features/ for Sentry P0 ${shortId}: ${title}. ` +
      `Include Sentry issue id ${issueId}, problem statement, repro, acceptance criteria, risk. ` +
      `In 00-Context or 01-Context include Author: JARVIS.`;
    const context =
      `Autonomous Tech Lead escalate (no product code). Sentry issue ${shortId} (${issueId}).`;

    const specAgent = getAgentDefinition('spec');
    const job = jobs.start({
      agent: specAgent,
      goal,
      context,
      project,
      sessionId: session.id,
      harness: {
        provider: options.provider,
        resolveProfile: options.resolveProfile,
        ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
      },
    });

    await auto.store?.append({
      kind: 'spec.fix',
      dryRun: false,
      summary: `Opening Spec FIX for Sentry P0 ${shortId}: ${title}`,
      refs: {
        sentryIssueId: issueId,
        sentryShortId: shortId,
        issueTitle: title,
        severity: 'P0',
        jobId: job.id,
      },
    });
  });

  // Chain: Spec job done → Coding validate_only → tech_lead.decision
  store.subscribeEvents((ev) => {
    if (ev.type !== 'job.completed' && ev.type !== 'job.failed') return;
    const job = ev.job;
    if (job.agentId !== 'spec' || !job.ok) return;
    const entry = auto.store
      ?.listRecent(30)
      .find((e) => e.kind === 'spec.fix' && e.refs.jobId === job.id);
    if (!entry?.refs.sentryIssueId) return;

    const fixId =
      extractFixIdFromText(job.summary ?? '') ||
      extractFixIdFromText(entry.summary) ||
      'FIX-???';
    const title = entry.refs.issueTitle ?? entry.refs.sentryShortId ?? 'Sentry issue';
    const line = formatFixResolvesLine(fixId, title);
    void auto.store?.patchEntry(entry.id, {
      summary: line,
      refs: {
        ...entry.refs,
        fixId,
      },
    });

    const project = store.project;
    const session = store.session;
    const jobs = store.jobs;
    if (!project || !session || !jobs) return;

    const coding = getAgentDefinition('coding');
    const goal =
      `validate_only: Review Spec package ${fixId} for Sentry P0 ${entry.refs.sentryShortId ?? entry.refs.sentryIssueId}. ` +
      `Return review JSON only (gaps, tests, risks, implemented:false). Do NOT write product code.`;
    const context = [
      `mode=validate_only`,
      job.summary ? `Spec summary: ${job.summary}` : '',
      entry.refs.specPath ? `specPath: ${entry.refs.specPath}` : '',
      `fixId: ${fixId}`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const reviewJob = jobs.start({
        agent: coding,
        goal,
        context,
        project,
        sessionId: session.id,
        harness: {
          provider: options.provider,
          resolveProfile: options.resolveProfile,
          ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
        },
      });
      void auto.store?.append({
        kind: 'coding.review',
        summary: `Coding validate_only queued for ${fixId}`,
        refs: {
          sentryIssueId: entry.refs.sentryIssueId,
          sentryShortId: entry.refs.sentryShortId,
          issueTitle: entry.refs.issueTitle,
          fixId,
          severity: 'P0',
          jobId: reviewJob.id,
          specPath: entry.refs.specPath,
        },
      });
    } catch {
      // job_busy etc. — non-fatal
    }
  });

  store.subscribeEvents((ev) => {
    if (ev.type !== 'job.completed' && ev.type !== 'job.failed') return;
    const job = ev.job;
    if (job.agentId !== 'coding') return;
    const review = auto.store
      ?.listRecent(40)
      .find((e) => e.kind === 'coding.review' && e.refs.jobId === job.id);
    if (!review) return;
    const decision = job.ok ? 'approved' : 'changes_requested';
    const fixId = review.refs.fixId ?? 'FIX-???';
    const title = review.refs.issueTitle ?? review.refs.sentryShortId ?? 'Sentry issue';
    const base = formatFixResolvesLine(fixId, title);
    void auto.store?.append({
      kind: 'tech_lead.decision',
      summary: job.ok
        ? `${base} — Tech Lead OK, waiting on you to implement`
        : `${base} — Tech Lead changes requested`,
      refs: {
        sentryIssueId: review.refs.sentryIssueId,
        sentryShortId: review.refs.sentryShortId,
        issueTitle: review.refs.issueTitle,
        fixId,
        severity: 'P0',
        decision,
        jobId: job.id,
        specPath: review.refs.specPath,
      },
    });
  });
}
