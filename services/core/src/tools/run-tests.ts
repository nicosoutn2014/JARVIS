import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { classifyCommand } from '@jarvis/permissions';
import { detectTestCommand } from '../dev/detect-package.js';
import { formatCommandPreview, spawnArgv } from '../dev/spawn-argv.js';
import type { RegisteredTool } from './types.js';

export const RunTestsInputSchema = z.object({
  /** Explicit argv. When omitted, Jarvis detects a known test command. */
  argv: z.array(z.string().min(1)).min(1).max(32).optional(),
  /** Prefer a package.json script name (e.g. test:unit). Unknown scripts need L2. */
  script: z.string().min(1).max(100).optional(),
  timeoutMs: z.number().int().positive().max(600_000).default(180_000),
});

export const RunTestsOutputSchema = z.object({
  argv: z.array(z.string()),
  exitCode: z.number().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  passed: z.boolean(),
  known: z.boolean(),
  reason: z.string(),
  truncated: z.boolean(),
  redacted: z.boolean(),
  durationMs: z.number(),
});

export const runTestsDeclaration: ToolDeclaration = {
  name: 'run_tests',
  description:
    'Run the project test suite. Detects pnpm/npm/yarn/bun/cargo/vitest. Unknown scripts require approval. Shows exact argv before permission.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 300_000,
  maxOutputBytes: 256_000,
};

export async function resolveRunTestsArgv(
  rootPath: string,
  input: z.infer<typeof RunTestsInputSchema>,
): Promise<{ argv: string[]; known: boolean; reason: string }> {
  if (input.argv && input.argv.length > 0) {
    const classified = classifyCommand(input.argv);
    if (classified.tier === 4) {
      throw new Error(classified.reason ?? 'Command denied');
    }
    const known =
      classified.tier === 1 ||
      (input.argv[0] === 'vitest' && input.argv[1] === 'run') ||
      (['pnpm', 'npm', 'yarn', 'bun'].includes(input.argv[0]!) && input.argv[1] === 'test');
    return {
      argv: input.argv,
      known,
      reason: known ? 'explicit known test argv' : 'explicit argv — confirm before run',
    };
  }
  const detected = await detectTestCommand(rootPath, input.script);
  if (detected.argv.length === 0) {
    throw new Error(detected.reason);
  }
  return detected;
}

export async function previewRunTests(
  rootPath: string,
  input: unknown,
): Promise<string | undefined> {
  const parsed = RunTestsInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  try {
    const resolved = await resolveRunTestsArgv(rootPath, parsed.data);
    const note = resolved.known ? '' : `\n\n⚠ ${resolved.reason}`;
    return `${formatCommandPreview(resolved.argv, rootPath)}\n(${resolved.reason})${note}`;
  } catch (err: unknown) {
    return `run_tests preview failed: ${err instanceof Error ? err.message : 'error'}`;
  }
}

export const runTestsTool: RegisteredTool<typeof RunTestsInputSchema, typeof RunTestsOutputSchema> =
  {
    declaration: runTestsDeclaration,
    inputSchema: RunTestsInputSchema,
    outputSchema: RunTestsOutputSchema,
    async execute(input, ctx) {
      const resolved = await resolveRunTestsArgv(ctx.project.rootPath, input);
      const classified = classifyCommand(resolved.argv);
      if (classified.tier === 4) {
        throw new Error(classified.reason ?? 'Command denied');
      }
      const result = await spawnArgv({
        argv: resolved.argv,
        cwd: ctx.project.rootPath,
        timeoutMs: input.timeoutMs,
        signal: ctx.signal,
      });
      return {
        argv: result.argv,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        passed: result.exitCode === 0,
        known: resolved.known,
        reason: resolved.reason,
        truncated: result.truncated,
        redacted: result.redacted,
        durationMs: result.durationMs,
      };
    },
  };
