import type { SpecialistResult } from '../jobs/specialist-result.js';
import { parseSpecialistResult } from '../jobs/specialist-result.js';

export const JOB_PAYLOAD_CHARS = 12_000;
export const JOB_PAYLOAD_WM_CHARS = 6_000;

export interface JobPayload {
  output: unknown;
  kind: 'json' | 'text';
}

export interface ToolResultForPayload {
  name: string;
  status: string;
  output?: unknown;
}

/**
 * Reusable specialist deliverable for dossier / session WM.
 * Prefer explicit SpecialistResult.data, then leftover assistant JSON,
 * then the last successful run_command stdout that parses as JSON.
 */
export function extractJobPayload(options: {
  assistantText: string;
  specialistResult?: SpecialistResult;
  toolResults?: readonly ToolResultForPayload[];
}): JobPayload | undefined {
  const fromResult = clipPayload(options.specialistResult?.data);
  if (fromResult) return fromResult;

  const leftover = leftoverAssistantText(options.assistantText);
  const fromText = coercePayload(leftover);
  if (fromText) return fromText;

  return payloadFromTools(options.toolResults);
}

export function stringifyJobPayload(payload: JobPayload, maxChars = JOB_PAYLOAD_WM_CHARS): string {
  const raw =
    payload.kind === 'json' ? JSON.stringify(payload.output, null, 2) : String(payload.output);
  if (raw.length <= maxChars) return raw;
  return `${raw.slice(0, maxChars)}…`;
}

export function leftoverAssistantText(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '' || !parseSpecialistResult(trimmed)) return trimmed;

  let leftover = trimmed.replace(/```(?:json)?\s*([\s\S]*?)```/gi, (full, inner: string) =>
    parseSpecialistResult(inner) ? '' : full,
  );

  for (let i = leftover.length - 1; i >= 0; i--) {
    if (leftover[i] !== '}') continue;
    const start = leftover.lastIndexOf('{', i);
    if (start < 0) continue;
    const slice = leftover.slice(start, i + 1);
    if (parseSpecialistResult(slice)) {
      leftover = `${leftover.slice(0, start)}${leftover.slice(i + 1)}`;
      break;
    }
  }
  return leftover.replace(/\s+/g, ' ').trim();
}

function payloadFromTools(
  results: readonly ToolResultForPayload[] | undefined,
): JobPayload | undefined {
  if (!results) return undefined;
  for (let i = results.length - 1; i >= 0; i--) {
    const t = results[i]!;
    if (t.status !== 'ok' || t.name !== 'run_command') continue;
    const stdout = commandStdout(t.output);
    if (stdout === undefined) continue;
    const parsed = extractJsonValue(stdout);
    if (parsed !== undefined) return clipPayload(parsed);
  }
  return undefined;
}

function commandStdout(output: unknown): string | undefined {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return undefined;
  const rec = output as { stdout?: unknown; exitCode?: unknown };
  if (rec.exitCode !== 0 && rec.exitCode !== undefined && rec.exitCode !== null) {
    return undefined;
  }
  return typeof rec.stdout === 'string' ? rec.stdout.trim() : undefined;
}

function coercePayload(text: string): JobPayload | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const parsed = extractJsonValue(trimmed);
  if (parsed !== undefined) return clipPayload(parsed);
  if (trimmed.length < 40) return undefined;
  if (/^(working|ok|done|listo|voy|sure)[\s!.]*$/i.test(trimmed)) return undefined;
  return clipPayload(trimmed);
}

function extractJsonValue(text: string): unknown | undefined {
  const trimmed = text.trim();
  const direct = tryJson(trimmed);
  if (direct !== undefined) return direct;

  for (let i = trimmed.length - 1; i >= 0; i--) {
    const ch = trimmed[i];
    if (ch !== '}' && ch !== ']') continue;
    const open = ch === '}' ? '{' : '[';
    const start = trimmed.lastIndexOf(open, i);
    if (start < 0) continue;
    const parsed = tryJson(trimmed.slice(start, i + 1));
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function tryJson(raw: string): unknown | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object') return value;
  } catch {
    // not JSON
  }
  return undefined;
}

function clipPayload(value: unknown): JobPayload | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return undefined;
    const parsed = extractJsonValue(trimmed);
    if (parsed !== undefined) return clipPayload(parsed);
    return {
      kind: 'text',
      output: trimmed.length > JOB_PAYLOAD_CHARS ? `${trimmed.slice(0, JOB_PAYLOAD_CHARS)}…` : trimmed,
    };
  }
  if (typeof value !== 'object') return undefined;
  const raw = JSON.stringify(value);
  if (raw === undefined) return undefined;
  if (raw.length <= JOB_PAYLOAD_CHARS) return { kind: 'json', output: value };
  return { kind: 'text', output: `${raw.slice(0, JOB_PAYLOAD_CHARS)}…` };
}
