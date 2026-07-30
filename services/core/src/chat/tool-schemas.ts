import type { ModelToolDefinition, ToolDeclaration } from '@jarvis/contracts';
import { listToolDeclarations } from '../tools/registry.js';

/** JSON Schema parameter objects exposed to the model (not Zod). */
const TOOL_PARAMETERS: Record<string, Record<string, unknown>> = {
  list_files: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Project-relative directory to list (default ".")' },
      maxDepth: { type: 'integer', description: 'Max recursion depth (default 3)' },
      maxEntries: { type: 'integer', description: 'Max entries to return (default 500)' },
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
