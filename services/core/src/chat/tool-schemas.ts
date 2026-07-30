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
      includeBody: { type: 'boolean' },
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
