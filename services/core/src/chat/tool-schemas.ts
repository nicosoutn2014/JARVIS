import type { ModelToolDefinition, ToolDeclaration } from '@jarvis/contracts';
import { listToolDeclarations } from '../tools/registry.js';

/** JSON Schema parameter objects exposed to the model (not Zod). */
const TOOL_PARAMETERS: Record<string, Record<string, unknown>> = {
  list_files: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Project-relative directory to list (default ".")' },
      maxDepth: { type: 'integer', description: 'Max recursion depth (default 2)' },
      maxEntries: { type: 'integer', description: 'Max entries to return (default 200)' },
    },
  },
  read_file: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Project-relative file path' },
      maxBytes: { type: 'integer', description: 'Max bytes to read (default 262144)' },
    },
    required: ['path'],
  },
  search_text: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Literal substring to find' },
      path: { type: 'string', description: 'Project-relative start directory (default ".")' },
      glob: { type: 'string', description: 'Optional path glob, e.g. "*.ts"' },
      maxMatches: { type: 'integer' },
    },
    required: ['query'],
  },
  write_patch: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Project-relative file path' },
      oldText: { type: 'string', description: 'Exact unique text to replace' },
      newText: { type: 'string', description: 'Replacement text' },
      create: { type: 'boolean', description: 'If true, create a new file with content' },
      content: { type: 'string', description: 'Full content when create=true' },
    },
    required: ['path'],
  },
  rename_path: {
    type: 'object',
    properties: {
      from: {
        type: 'string',
        description: 'Existing project-relative file or directory path to rename/move',
      },
      to: {
        type: 'string',
        description:
          'New project-relative path (parent must exist; destination must not already exist)',
      },
    },
    required: ['from', 'to'],
  },
  run_command: {
    type: 'object',
    properties: {
      argv: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Argument vector only (no shell). e.g. ["pnpm","test"]. npx is not available, and running a script (node <file>, pnpm run <name>) needs a higher-impact approval than plain tooling.',
      },
      timeoutMs: { type: 'integer' },
    },
    required: ['argv'],
  },
  brain_query: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Note path, title, or id within the brain' },
      includeBody: {
        type: 'boolean',
        description: 'Include note body text (defaults to true)',
      },
      maxBodyChars: { type: 'integer' },
    },
    required: ['query'],
  },
  brain_neighbors: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Note path, title, or id' },
    },
    required: ['query'],
  },
  brain_path: {
    type: 'object',
    properties: {
      from: { type: 'string' },
      to: { type: 'string' },
      maxDepth: { type: 'integer' },
    },
    required: ['from', 'to'],
  },
  brain_search: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Full-text query over the brain index' },
      limit: { type: 'integer' },
    },
    required: ['query'],
  },
  delegate: {
    type: 'object',
    properties: {
      agentId: {
        type: 'string',
        description:
          'Specialist id: coding (or developer), architecture, discovery, stats, documentation, spec, web',
      },
      goal: {
        type: 'string',
        description:
          'Clear task for the specialist. For FEAT/FIX review/implement/rename/edit include the exact specs/features/{ID}-full-slug/ path (not just the id).',
      },
      context: {
        type: 'string',
        description:
          'Optional brief. For spec work, repeat exact folder paths and rename_path from→to when renaming.',
      },
    },
    required: ['agentId', 'goal'],
  },
  cancel_job: {
    type: 'object',
    properties: {
      jobId: {
        type: 'string',
        description:
          'Optional UUID of the job to cancel. Omit to cancel the current queued/running job for the project.',
      },
    },
  },
  save_conversation: {
    type: 'object',
    properties: {
      title: {
        type: 'string',
        description: 'Optional short title for the pinned session (defaults to first user line)',
      },
    },
  },
  stats_snapshot: {
    type: 'object',
    properties: {
      refresh: {
        type: 'boolean',
        description:
          'If true, run collectors before reading. Prefer false; versus/deltas use SQLite.',
      },
    },
  },
  stats_concept: {
    type: 'object',
    properties: {
      concept: {
        type: 'string',
        enum: ['bookings', 'revenue', 'payments', 'reliability', 'support', 'stores'],
        description: 'Board concept to expand from the latest snapshot (no collect)',
      },
    },
    required: ['concept'],
  },
  stats_collect: {
    type: 'object',
    properties: {},
  },
  mongo_query: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['count', 'find', 'aggregate'],
        description: 'Read-only Mongo dig-in (never writes)',
      },
      collection: {
        type: 'string',
        description: 'Collection name (e.g. chefs, bookings)',
      },
      filter: {
        type: 'object',
        description: 'Mongo filter for count/find',
        additionalProperties: true,
      },
      projection: {
        type: 'object',
        description: 'Optional find projection',
        additionalProperties: true,
      },
      pipeline: {
        type: 'array',
        description: 'Aggregation pipeline (aggregate only; no $out/$merge)',
        items: { type: 'object', additionalProperties: true },
      },
      limit: {
        type: 'number',
        description: 'Max docs for find/aggregate (default 20, max 50)',
      },
    },
    required: ['action', 'collection'],
  },
  stats_mark_briefed: {
    type: 'object',
    properties: {},
  },
  stats_hud: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['brief', 'concept', 'show', 'focus', 'clear'],
        description:
          'brief=clear+default cards; concept=additive pack+focus; show=additive from metricKeys/cards; focus=enlarge; clear=empty',
      },
      concept: {
        type: 'string',
        enum: ['bookings', 'revenue', 'payments', 'reliability', 'support', 'stores'],
      },
      focusCardId: {
        type: 'string',
        description: 'Card id / metric key to enlarge and center',
      },
      metricKeys: {
        type: 'array',
        items: { type: 'string' },
        description: 'Snapshot metric keys to show (server fills values)',
      },
      cards: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            metricKey: { type: 'string' },
            kind: { type: 'string', enum: ['kpi', 'sparkline', 'bars', 'list'] },
            subtitle: { type: 'string' },
          },
          required: ['id', 'title'],
        },
        description: 'Agent-composed card specs; values hydrated from metricKey',
      },
    },
    required: ['action'],
  },
  mail_inbox: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['search', 'read', 'preview', 'draft', 'send', 'discard'],
        description:
          'search/read; preview=show up to 4 cinematic cards (unread by default); draft=stage reply (no send); send after user confirms; discard=clear draft',
      },
      account: {
        type: 'string',
        description:
          'Our mailbox: support|soporte|ayuda → soporte@…; info → info@…. English “support” is soporte — never put mailbox names in query',
      },
      folder: { type: 'string', description: 'IMAP folder (default INBOX)' },
      unreadOnly: {
        type: 'boolean',
        description: 'Search/preview unseen only (use true when user asks for unread)',
      },
      query: {
        type: 'string',
        description:
          'Person or topic only (subject/from/body). Omit to list recent mail. Do not pass support/soporte/info here',
      },
      sinceDays: {
        type: 'number',
        description: 'Look back N days for search/preview (default 14)',
      },
      limit: {
        type: 'number',
        description: 'Max search results (1–20). Preview UI still shows at most 4 cards.',
      },
      uid: {
        type: 'number',
        description: 'Message UID (required for read/draft)',
      },
      body: {
        type: 'string',
        description:
          'Reply body text (required for draft). MUST be in the same language as the original inbound email (Spanish inbound → Spanish body). Edits must preserve that language; do not translate to English unless the user asks.',
      },
      to: { type: 'string', description: 'Optional To override for draft' },
      subject: { type: 'string', description: 'Optional subject override for draft' },
    },
    required: ['action'],
  },
  session_dossier: {
    type: 'object',
    properties: {
      agentId: {
        type: 'string',
        description: 'Optional specialist id filter (stats, discovery, spec, …)',
      },
      includeStale: {
        type: 'boolean',
        description: 'Include stale dossier entries (default false)',
      },
      limit: {
        type: 'number',
        description: 'Max entries to return (default 8)',
      },
    },
  },
  ops_brief: {
    type: 'object',
    properties: {
      unsolicited: {
        type: 'boolean',
        description: 'true for wake/schedule (anti-spam); false when user asked',
      },
      refresh: { type: 'boolean', description: 'Run stats collectors first' },
      emitHud: { type: 'boolean', description: 'Emit stats HUD brief cards (default true)' },
    },
  },
  autonomy_ledger: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['unbriefed', 'recent', 'mark_briefed'],
      },
      ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional entry ids for mark_briefed',
      },
    },
  },
  sentry_issues: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['list', 'classify', 'get', 'resolve', 'reopen'],
        description:
          'get = issue detail + latest event/stack (prefer for dig-ins); list/classify for board; resolve/reopen mutate',
      },
      issueId: {
        type: 'string',
        description: 'Numeric id or shortId (e.g. REACT-NATIVE-2R). Required for get/resolve/reopen',
      },
      limit: { type: 'number' },
    },
    required: ['action'],
  },
  mail_triage: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['start', 'current', 'classify', 'skip', 'next', 'status', 'clear'],
      },
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            uid: { type: 'number' },
            account: { type: 'string' },
            folder: { type: 'string' },
            subject: { type: 'string' },
            from: { type: 'string' },
          },
          required: ['uid', 'account', 'subject', 'from'],
        },
      },
      classification: {
        type: 'string',
        enum: ['payment', 'order', 'account', 'spam', 'other'],
      },
    },
    required: ['action'],
  },
};

export function modelToolDefinitions(
  declarations: ToolDeclaration[] = listToolDeclarations(),
): ModelToolDefinition[] {
  return declarations.map((d) => ({
    name: d.name,
    description: d.description,
    parameters: TOOL_PARAMETERS[d.name] ?? { type: 'object', properties: {} },
  }));
}
