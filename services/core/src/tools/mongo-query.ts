import { MongoClient, type Document } from 'mongodb';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { loadProjectStatsConfig } from '../stats/config.js';
import { loadProjectSecrets } from '../stats/secrets.js';
import {
  formatMongoConnectError,
  resolveMongoConfig,
} from '../stats/collectors/mongo-config.js';
import type { RegisteredTool } from './types.js';

const MAX_FIND = 50;
const MAX_PIPELINE = 12;
const MAX_OUTPUT_DOCS = 50;
const QUERY_TIMEOUT_MS = 20_000;

/** Stages that mutate or export data — never allowed. */
const FORBIDDEN_STAGES = new Set([
  '$out',
  '$merge',
  '$changeStream',
  '$listSessions',
  '$listLocalSessions',
]);

export const MongoQueryInputSchema = z.object({
  action: z.enum(['count', 'find', 'aggregate']),
  collection: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'collection must be a simple identifier'),
  /** Mongo filter document (count / find). */
  filter: z.record(z.string(), z.unknown()).optional(),
  /** Projection for find. */
  projection: z.record(z.string(), z.unknown()).optional(),
  /**
   * Find sort spec chosen by the model from the ask, e.g. `{ createdAt: -1 }`
   * (newest first) or `{ createdAt: 1 }` (oldest first). When order matters,
   * always set this — natural order is not chronological.
   */
  sort: z.record(z.string(), z.union([z.literal(1), z.literal(-1)])).optional(),
  /** Aggregation pipeline (aggregate only). */
  pipeline: z.array(z.record(z.string(), z.unknown())).max(MAX_PIPELINE).optional(),
  limit: z.number().int().min(1).max(MAX_FIND).default(20),
});

export const MongoQueryOutputSchema = z.object({
  ok: z.boolean(),
  action: z.enum(['count', 'find', 'aggregate']),
  collection: z.string(),
  count: z.number().int().nonnegative().optional(),
  documents: z.array(z.record(z.string(), z.unknown())).default([]),
  spokenHint: z.string().optional(),
  error: z.string().optional(),
});

export const mongoQueryDeclaration: ToolDeclaration = {
  name: 'mongo_query',
  description:
    'Read-only MongoDB dig-in (count / find / aggregate) using the project stats Mongo URI. ' +
    'Dates in Mongo are UTC instants — convert America/Argentina/Buenos_Aires calendar windows to UTC $gte/$lt. ' +
    'Pick the datetime field that matches the ask or board metric (created vs scheduled/event vs updated); ' +
    'reproduce collector predicates when explaining board figures. ' +
    'When order matters (latest, oldest, top N, chronological): set find.sort ' +
    '(1 asc / -1 desc from the ask) or aggregate $sort, then limit — never find+limit alone ' +
    '(natural order is not chronological). Never writes. ' +
    'Do not put secrets in filter/pipeline. Speak counts and short summaries — do not dump full docs unless asked.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 60_000,
  maxOutputBytes: 48_000,
};

export type MongoConnect = (uri: string) => Promise<MongoClient>;

const defaultConnect: MongoConnect = (uri) =>
  MongoClient.connect(uri, {
    serverSelectionTimeoutMS: 8_000,
    connectTimeoutMS: 8_000,
  });

/** @internal exported for unit tests */
export function assertReadOnlyPipeline(pipeline: Document[]): void {
  if (pipeline.length > MAX_PIPELINE) {
    throw new Error(`pipeline_too_long: max ${String(MAX_PIPELINE)} stages`);
  }
  for (const stage of pipeline) {
    const keys = Object.keys(stage);
    if (keys.length === 0) throw new Error('pipeline_empty_stage');
    for (const key of keys) {
      if (!key.startsWith('$')) {
        throw new Error(`pipeline_invalid_stage: ${key}`);
      }
      if (FORBIDDEN_STAGES.has(key)) {
        throw new Error(`pipeline_write_forbidden: ${key}`);
      }
    }
  }
}

/** @internal */
export function truncateDocs(docs: Document[], max = MAX_OUTPUT_DOCS): Document[] {
  return docs.slice(0, max).map((d) => sanitizeDoc(d));
}

function sanitizeDoc(doc: Document): Record<string, unknown> {
  // Drop huge binary / buffer-looking fields; keep JSON-safe representation.
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) {
    if (Buffer.isBuffer(v)) continue;
    if (typeof v === 'bigint') {
      out[k] = v.toString();
      continue;
    }
    out[k] = v as unknown;
  }
  return out;
}

function spokenCount(collection: string, n: number): string {
  return `${String(n)} document${n === 1 ? '' : 's'} in ${collection}.`;
}

/** Short permission / audit line — never the long tool description. */
export function previewMongoQuery(input: unknown): string {
  if (typeof input !== 'object' || input === null) return 'mongo_query';
  const action = readField(input, 'action') || 'find';
  const collection = readField(input, 'collection') || '?';
  const limitRaw = Reflect.get(input, 'limit');
  const limit = typeof limitRaw === 'number' && Number.isFinite(limitRaw) ? limitRaw : undefined;
  const sort = Reflect.get(input, 'sort');
  const sortBits =
    typeof sort === 'object' && sort !== null
      ? Object.entries(sort as Record<string, unknown>)
          .map(([k, v]) => `${k}:${String(v)}`)
          .join(',')
      : '';
  const parts = [`${action} ${collection}`];
  if (sortBits) parts.push(`sort ${sortBits}`);
  if (limit !== undefined) parts.push(`limit ${String(limit)}`);
  if (action === 'aggregate') {
    const pipeline = Reflect.get(input, 'pipeline');
    const n = Array.isArray(pipeline) ? pipeline.length : 0;
    parts.push(`${String(n)} stage(s)`);
  } else if (Reflect.get(input, 'filter') !== undefined) {
    parts.push('with filter');
  }
  return parts.join(' · ');
}

function readField(input: object, field: string): string {
  const v = Reflect.get(input, field);
  return typeof v === 'string' ? v : '';
}

export function createMongoQueryTool(options?: {
  connect?: MongoConnect;
}): RegisteredTool<typeof MongoQueryInputSchema, typeof MongoQueryOutputSchema> {
  const connect = options?.connect ?? defaultConnect;
  return {
    declaration: mongoQueryDeclaration,
    inputSchema: MongoQueryInputSchema,
    outputSchema: MongoQueryOutputSchema,
    async execute(input, ctx) {
      if (!ctx.project) {
        return {
          ok: false,
          action: input.action,
          collection: input.collection,
          documents: [],
          error: 'project_required',
        };
      }
      const config = await loadProjectStatsConfig(ctx.project.rootPath);
      if (!config) {
        return {
          ok: false,
          action: input.action,
          collection: input.collection,
          documents: [],
          error: 'stats_config_missing',
        };
      }
      const secrets = await loadProjectSecrets(ctx.project.rootPath);
      const resolved = resolveMongoConfig(config, secrets);
      if (!resolved.ok) {
        return {
          ok: false,
          action: input.action,
          collection: input.collection,
          documents: [],
          error: resolved.error,
        };
      }

      let client: MongoClient | undefined;
      try {
        if (ctx.signal.aborted) throw new Error('cancelled');
        client = await connect(resolved.mongo.uri);
        const db = resolved.mongo.dbName
          ? client.db(resolved.mongo.dbName)
          : client.db();
        const coll = db.collection(input.collection);
        const filter = (input.filter ?? {}) as Document;

        if (input.action === 'count') {
          const count = await coll.countDocuments(filter, {
            maxTimeMS: QUERY_TIMEOUT_MS,
            ...(ctx.signal !== undefined ? { } : {}),
          });
          return {
            ok: true,
            action: 'count',
            collection: input.collection,
            count,
            documents: [],
            spokenHint: spokenCount(input.collection, count),
          };
        }

        if (input.action === 'find') {
          let cursor = coll.find(filter, {
            maxTimeMS: QUERY_TIMEOUT_MS,
            ...(input.projection ? { projection: input.projection as Document } : {}),
          });
          if (input.sort && Object.keys(input.sort).length > 0) {
            cursor = cursor.sort(input.sort as Document);
          }
          cursor = cursor.limit(input.limit);
          const docs = await cursor.toArray();
          const documents = truncateDocs(docs, input.limit);
          return {
            ok: true,
            action: 'find',
            collection: input.collection,
            count: documents.length,
            documents,
            spokenHint: `Returned ${String(documents.length)} ${input.collection} row(s).`,
          };
        }

        // aggregate
        const pipeline = (input.pipeline ?? []) as Document[];
        assertReadOnlyPipeline(pipeline);
        const capped = [
          ...pipeline,
          { $limit: Math.min(input.limit, MAX_FIND) },
        ];
        const docs = await coll
          .aggregate(capped, { maxTimeMS: QUERY_TIMEOUT_MS })
          .toArray();
        const documents = truncateDocs(docs, input.limit);
        return {
          ok: true,
          action: 'aggregate',
          collection: input.collection,
          count: documents.length,
          documents,
          spokenHint: `Aggregate returned ${String(documents.length)} row(s) from ${input.collection}.`,
        };
      } catch (err: unknown) {
        return {
          ok: false,
          action: input.action,
          collection: input.collection,
          documents: [],
          error: formatMongoConnectError(err),
        };
      } finally {
        await client?.close().catch(() => undefined);
      }
    },
  };
}

export const mongoQueryTool = createMongoQueryTool();
