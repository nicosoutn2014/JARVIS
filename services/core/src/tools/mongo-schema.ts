import { MongoClient } from 'mongodb';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { loadProjectStatsConfig } from '../stats/config.js';
import { loadProjectSecrets } from '../stats/secrets.js';
import { resolveMongoConfig } from '../stats/collectors/mongo-config.js';
import type { RegisteredTool } from './types.js';
import type { MongoConnect } from './mongo-query.js';

const QUERY_TIMEOUT_MS = 20_000;
const MAX_COLLECTIONS = 80;
const MAX_FIELDS = 80;
/** Flatten nested plain objects this many levels (e.g. bio.dishes). */
const MAX_SAMPLE_DEPTH = 2;

const REDACT_KEY =
  /^(password|passwd|secret|token|api[_-]?key|authorization|private[_-]?key|refresh[_-]?token)$/i;

export const MongoSchemaInputSchema = z.object({
  action: z.enum(['list_collections', 'sample']),
  collection: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'collection must be a simple identifier')
    .optional(),
});

export const MongoSchemaFieldSchema = z.object({
  key: z.string(),
  type: z.string(),
});

export const MongoSchemaOutputSchema = z.object({
  ok: z.boolean(),
  action: z.enum(['list_collections', 'sample']),
  collections: z.array(z.string()).default([]),
  collection: z.string().optional(),
  fields: z.array(MongoSchemaFieldSchema).default([]),
  spokenHint: z.string().optional(),
  error: z.string().optional(),
});

export const mongoSchemaDeclaration: ToolDeclaration = {
  name: 'mongo_schema',
  description:
    'Discover MongoDB collections and sample field keys/types (read-only) using the project stats URI. ' +
    'sample returns nested dotted paths (e.g. bio.dishes: array<ObjectId>). ' +
    'Call before ad-hoc mongo_query when unsure of names or shape. Never writes.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 60_000,
  maxOutputBytes: 32_000,
};

const defaultConnect: MongoConnect = (uri) =>
  MongoClient.connect(uri, {
    serverSelectionTimeoutMS: 8_000,
    connectTimeoutMS: 8_000,
  });

/** @internal */
export function inferFieldType(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'bigint') return 'bigint';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (Buffer.isBuffer(value)) return 'buffer';
  if (typeof value === 'object') {
    const ctor = (value as { constructor?: { name?: string } }).constructor?.name;
    if (ctor === 'ObjectId') return 'ObjectId';
    if (ctor === 'Decimal128') return 'Decimal128';
    return 'object';
  }
  return typeof value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value instanceof Date || Buffer.isBuffer(value)) return false;
  const ctor = (value as { constructor?: { name?: string } }).constructor?.name;
  if (ctor === 'ObjectId' || ctor === 'Decimal128') return false;
  return true;
}

/** @internal — dotted paths for nested objects; array<T> when first element typed. */
export function sampleFields(
  doc: Record<string, unknown>,
  prefix = '',
  depth = 0,
): Array<{ key: string; type: string }> {
  const fields: Array<{ key: string; type: string }> = [];
  for (const [key, value] of Object.entries(doc)) {
    if (fields.length >= MAX_FIELDS) break;
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (REDACT_KEY.test(key)) {
      fields.push({ key: path, type: 'redacted' });
      continue;
    }
    if (Array.isArray(value)) {
      const inner = value.length > 0 ? inferFieldType(value[0]) : 'unknown';
      fields.push({ key: path, type: `array<${inner}>` });
      if (
        depth < MAX_SAMPLE_DEPTH &&
        value.length > 0 &&
        isPlainObject(value[0]) &&
        fields.length < MAX_FIELDS
      ) {
        fields.push(...sampleFields(value[0], `${path}[]`, depth + 1));
      }
      continue;
    }
    const type = inferFieldType(value);
    fields.push({ key: path, type });
    if (depth < MAX_SAMPLE_DEPTH && isPlainObject(value) && fields.length < MAX_FIELDS) {
      fields.push(...sampleFields(value, path, depth + 1));
    }
  }
  return fields.slice(0, MAX_FIELDS);
}

function redactUri(message: string): string {
  return message.replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://***').slice(0, 240);
}

/** Short permission / audit line — never the long tool description. */
export function previewMongoSchema(input: unknown): string {
  if (typeof input !== 'object' || input === null) return 'mongo_schema';
  const action = typeof Reflect.get(input, 'action') === 'string' ? String(Reflect.get(input, 'action')) : '?';
  if (action === 'list_collections') return 'mongo_schema · list collections';
  const collection =
    typeof Reflect.get(input, 'collection') === 'string'
      ? String(Reflect.get(input, 'collection'))
      : '?';
  return `mongo_schema · sample ${collection}`;
}

export function createMongoSchemaTool(options?: {
  connect?: MongoConnect;
}): RegisteredTool<typeof MongoSchemaInputSchema, typeof MongoSchemaOutputSchema> {
  const connect = options?.connect ?? defaultConnect;
  return {
    declaration: mongoSchemaDeclaration,
    inputSchema: MongoSchemaInputSchema,
    outputSchema: MongoSchemaOutputSchema,
    async execute(input, ctx) {
      if (!ctx.project) {
        return {
          ok: false,
          action: input.action,
          collections: [],
          fields: [],
          error: 'project_required',
        };
      }
      if (input.action === 'sample' && !input.collection) {
        return {
          ok: false,
          action: input.action,
          collections: [],
          fields: [],
          error: 'collection_required',
        };
      }

      const config = await loadProjectStatsConfig(ctx.project.rootPath);
      if (!config) {
        return {
          ok: false,
          action: input.action,
          collections: [],
          fields: [],
          error: 'stats_config_missing',
        };
      }
      const secrets = await loadProjectSecrets(ctx.project.rootPath);
      const resolved = resolveMongoConfig(config, secrets);
      if (!resolved.ok) {
        return {
          ok: false,
          action: input.action,
          collections: [],
          fields: [],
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

        if (input.action === 'list_collections') {
          const names = (
            await db.listCollections({}, { nameOnly: true }).toArray()
          )
            .map((c) => c.name)
            .filter((n) => typeof n === 'string' && !n.startsWith('system.'))
            .sort((a, b) => a.localeCompare(b))
            .slice(0, MAX_COLLECTIONS);
          return {
            ok: true,
            action: 'list_collections',
            collections: names,
            fields: [],
            spokenHint: `${String(names.length)} collection(s) available.`,
          };
        }

        const collection = input.collection!;
        const doc = await db.collection(collection).findOne(
          {},
          { maxTimeMS: QUERY_TIMEOUT_MS },
        );
        if (!doc) {
          return {
            ok: true,
            action: 'sample',
            collection,
            collections: [collection],
            fields: [],
            spokenHint: `${collection} has no documents to sample.`,
          };
        }
        const fields = sampleFields(doc as Record<string, unknown>);
        return {
          ok: true,
          action: 'sample',
          collection,
          collections: [collection],
          fields,
          spokenHint: `${collection}: ${String(fields.length)} field(s) in sample doc.`,
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'mongo_schema_failed';
        return {
          ok: false,
          action: input.action,
          collections: [],
          fields: [],
          error: redactUri(message),
        };
      } finally {
        await client?.close().catch(() => undefined);
      }
    },
  };
}

export const mongoSchemaTool = createMongoSchemaTool();
