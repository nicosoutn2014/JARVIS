import {
  CloudWatchLogsClient,
  FilterLogEventsCommand,
  GetQueryResultsCommand,
  StartQueryCommand,
} from '@aws-sdk/client-cloudwatch-logs';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { loadProjectStatsConfig } from '../stats/config.js';
import {
  resolveCloudWatchConfig,
  resolveLogGroupName,
} from '../stats/collectors/cloudwatch-config.js';
import type { RegisteredTool } from './types.js';

const MAX_EVENTS = 50;
const MAX_MESSAGE = 2_000;
const MAX_INSIGHTS_ROWS = 50;
const DEFAULT_WINDOW_MINUTES = 60;
const MAX_WINDOW_MINUTES = 60 * 24 * 14; // 14 days
const INSIGHTS_POLL_MS = 400;
const INSIGHTS_MAX_POLLS = 40;

export const CloudWatchLogsInputSchema = z.object({
  action: z.enum(['filter', 'insights']),
  /** Alias from stats.json (e.g. api) or full log group name starting with /. */
  logGroup: z.string().min(1).max(512),
  /** FilterLogEvents pattern (filter action). */
  filterPattern: z.string().max(1_024).optional(),
  /** Logs Insights query string (insights action). */
  query: z.string().max(4_096).optional(),
  /** Lookback window in minutes (default 60, max 14 days). */
  windowMinutes: z.number().int().min(1).max(MAX_WINDOW_MINUTES).default(DEFAULT_WINDOW_MINUTES),
  limit: z.number().int().min(1).max(MAX_EVENTS).default(20),
});

export const CloudWatchLogEventSchema = z.object({
  timestamp: z.string().optional(),
  message: z.string(),
  logStreamName: z.string().optional(),
});

export const CloudWatchLogsOutputSchema = z.object({
  ok: z.boolean(),
  action: z.enum(['filter', 'insights']),
  logGroup: z.string().optional(),
  events: z.array(CloudWatchLogEventSchema).default([]),
  rows: z.array(z.record(z.string(), z.string())).default([]),
  spokenHint: z.string().optional(),
  error: z.string().optional(),
});

export const cloudwatchLogsDeclaration: ToolDeclaration = {
  name: 'cloudwatch_logs',
  description:
    'Read-only CloudWatch Logs dig-in (filter or Logs Insights) using project stats cloudwatch sources. ' +
    'Compose filterPattern / query from the user ask. Never invent log lines. Auth via AWS default credentials.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 90_000,
  maxOutputBytes: 64_000,
};

export type CloudWatchLogsClientFactory = (region: string) => CloudWatchLogsClient;

const defaultClient: CloudWatchLogsClientFactory = (region) =>
  new CloudWatchLogsClient({ region });

function truncateMessage(message: string): string {
  if (message.length <= MAX_MESSAGE) return message;
  return `${message.slice(0, MAX_MESSAGE)}…`;
}

/** Short permission / audit line — never the long tool description. */
export function previewCloudwatchLogs(input: unknown): string {
  if (typeof input !== 'object' || input === null) return 'cloudwatch_logs';
  const action =
    typeof Reflect.get(input, 'action') === 'string' ? String(Reflect.get(input, 'action')) : 'filter';
  const logGroup =
    typeof Reflect.get(input, 'logGroup') === 'string'
      ? String(Reflect.get(input, 'logGroup'))
      : '?';
  const windowRaw = Reflect.get(input, 'windowMinutes');
  const window =
    typeof windowRaw === 'number' && Number.isFinite(windowRaw) ? `${String(windowRaw)}m` : '';
  const parts = [`cloudwatch ${action}`, logGroup];
  if (window) parts.push(window);
  return parts.join(' · ');
}

function windowBounds(windowMinutes: number): { start: number; end: number } {
  const end = Date.now();
  const start = end - windowMinutes * 60_000;
  return { start, end };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('cancelled'));
      return;
    }
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(t);
      reject(new Error('cancelled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createCloudwatchLogsTool(options?: {
  clientFactory?: CloudWatchLogsClientFactory;
}): RegisteredTool<typeof CloudWatchLogsInputSchema, typeof CloudWatchLogsOutputSchema> {
  const clientFactory = options?.clientFactory ?? defaultClient;
  return {
    declaration: cloudwatchLogsDeclaration,
    inputSchema: CloudWatchLogsInputSchema,
    outputSchema: CloudWatchLogsOutputSchema,
    async execute(input, ctx) {
      if (!ctx.project) {
        return {
          ok: false,
          action: input.action,
          events: [],
          rows: [],
          error: 'project_required',
        };
      }
      const config = await loadProjectStatsConfig(ctx.project.rootPath);
      if (!config) {
        return {
          ok: false,
          action: input.action,
          events: [],
          rows: [],
          error: 'stats_config_missing',
        };
      }
      const resolved = resolveCloudWatchConfig(config);
      if (!resolved.ok) {
        return {
          ok: false,
          action: input.action,
          events: [],
          rows: [],
          error: resolved.error,
        };
      }
      const group = resolveLogGroupName(resolved.cloudwatch, input.logGroup);
      if (!group.ok) {
        return {
          ok: false,
          action: input.action,
          events: [],
          rows: [],
          error: group.error,
        };
      }

      const { start, end } = windowBounds(input.windowMinutes);
      const client = clientFactory(resolved.cloudwatch.region);

      try {
        if (ctx.signal.aborted) throw new Error('cancelled');

        if (input.action === 'filter') {
          const out = await client.send(
            new FilterLogEventsCommand({
              logGroupName: group.name,
              startTime: start,
              endTime: end,
              filterPattern: input.filterPattern?.trim() || undefined,
              limit: input.limit,
            }),
          );
          const events = (out.events ?? [])
            .slice(0, input.limit)
            .map((e) => ({
              ...(e.timestamp !== undefined
                ? { timestamp: new Date(e.timestamp).toISOString() }
                : {}),
              message: truncateMessage(e.message ?? ''),
              ...(e.logStreamName ? { logStreamName: e.logStreamName } : {}),
            }));
          return {
            ok: true,
            action: 'filter',
            logGroup: group.name,
            events,
            rows: [],
            spokenHint: `${String(events.length)} log event(s) from ${group.name}.`,
          };
        }

        // insights
        const query = input.query?.trim() ?? '';
        if (query === '') {
          return {
            ok: false,
            action: 'insights',
            logGroup: group.name,
            events: [],
            rows: [],
            error: 'query_required',
          };
        }
        const started = await client.send(
          new StartQueryCommand({
            logGroupName: group.name,
            startTime: Math.floor(start / 1000),
            endTime: Math.floor(end / 1000),
            queryString: query,
            limit: Math.min(input.limit, MAX_INSIGHTS_ROWS),
          }),
        );
        const queryId = started.queryId;
        if (!queryId) {
          return {
            ok: false,
            action: 'insights',
            logGroup: group.name,
            events: [],
            rows: [],
            error: 'insights_no_query_id',
          };
        }

        let status = 'Running';
        let results: Array<Array<{ field?: string; value?: string }>> | undefined;
        for (let i = 0; i < INSIGHTS_MAX_POLLS; i++) {
          if (ctx.signal.aborted) throw new Error('cancelled');
          const got = await client.send(new GetQueryResultsCommand({ queryId }));
          status = got.status ?? 'Unknown';
          if (status === 'Complete' || status === 'Failed' || status === 'Cancelled') {
            results = got.results as Array<Array<{ field?: string; value?: string }>> | undefined;
            break;
          }
          await sleep(INSIGHTS_POLL_MS, ctx.signal);
        }

        if (status !== 'Complete') {
          return {
            ok: false,
            action: 'insights',
            logGroup: group.name,
            events: [],
            rows: [],
            error: `insights_status: ${status}`,
          };
        }

        const rows = (results ?? []).slice(0, input.limit).map((cols) => {
          const row: Record<string, string> = {};
          for (const cell of cols) {
            if (cell.field && cell.value !== undefined) {
              row[cell.field] = truncateMessage(cell.value);
            }
          }
          return row;
        });

        return {
          ok: true,
          action: 'insights',
          logGroup: group.name,
          events: [],
          rows,
          spokenHint: `Insights returned ${String(rows.length)} row(s) from ${group.name}.`,
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'cloudwatch_logs_failed';
        return {
          ok: false,
          action: input.action,
          logGroup: group.name,
          events: [],
          rows: [],
          error: message.slice(0, 240),
        };
      }
    },
  };
}

export const cloudwatchLogsTool = createCloudwatchLogsTool();
