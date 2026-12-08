import { z } from 'zod';

/**
 * Structured close-out every specialist must emit as its last message.
 * See agents/SPECIALIST.md.
 */
const RESULT_KEYS = new Set(['status', 'summary', 'artifacts', 'sources', 'errors', 'data']);

export const SpecialistResultSchema = z.object({
  status: z.enum(['done', 'failed', 'partial']),
  summary: z.string().min(1).max(2_000),
  artifacts: z.array(z.string().min(1)).default([]),
  sources: z.array(z.string().min(1)).default([]),
  errors: z.array(z.string().min(1)).default([]),
  /** Reusable deliverable (extractor JSON, findings). Jarvis shows this later. */
  data: z.unknown().optional(),
});

export type SpecialistResult = z.infer<typeof SpecialistResultSchema>;

/**
 * Find the last JSON object in `text` that validates as SpecialistResult.
 * Tolerates accidental prose before/after or markdown fences.
 */
export function parseSpecialistResult(text: string): SpecialistResult | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates: string[] = [];
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  candidates.push(trimmed);

  // Scan for `{...}` objects from the end (prefer the closing result).
  for (const blob of candidates) {
    const parsed = tryParseObject(blob);
    if (parsed) return parsed;

    for (let i = blob.length - 1; i >= 0; i--) {
      if (blob[i] !== '}') continue;
      const start = blob.lastIndexOf('{', i);
      if (start < 0) continue;
      const slice = blob.slice(start, i + 1);
      const ok = tryParseObject(slice);
      if (ok) return ok;
    }
  }
  return undefined;
}

function tryParseObject(raw: string): SpecialistResult | undefined {
  try {
    const obj: unknown = JSON.parse(raw);
    const result = SpecialistResultSchema.safeParse(obj);
    if (!result.success) return undefined;
    if (result.data.data !== undefined) return result.data;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return result.data;
    const extras: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (!RESULT_KEYS.has(key)) extras[key] = value;
    }
    if (Object.keys(extras).length === 0) return result.data;
    return { ...result.data, data: extras };
  } catch {
    return undefined;
  }
}
