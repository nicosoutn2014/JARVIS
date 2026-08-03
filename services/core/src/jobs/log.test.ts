import { describe, expect, it } from 'vitest';
import { JarvisJobSchema } from '@jarvis/contracts';
import { JOB_LOG_MAX, appendJobLog, makeJobLogEntry } from './log.js';

describe('job log helpers', () => {
  it('caps log length by dropping oldest entries', () => {
    const job = JarvisJobSchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      agentId: 'spec',
      goal: 'Write FEAT',
      projectId: '22222222-2222-4222-8222-222222222222',
      status: 'running',
      log: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    let log = job.log;
    for (let i = 0; i < JOB_LOG_MAX + 5; i += 1) {
      log = appendJobLog({ ...job, log }, makeJobLogEntry('tool', `line ${String(i)}`));
    }
    expect(log).toHaveLength(JOB_LOG_MAX);
    expect(log[0]?.message).toBe('line 5');
    expect(log.at(-1)?.message).toBe(`line ${String(JOB_LOG_MAX + 4)}`);
  });
});
