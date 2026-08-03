import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { selectProject } from '../project.js';
import {
  findProjectsByName,
  loadProjectRecents,
  projectSearchRoots,
  rememberProjectRecent,
} from '../project/browse.js';
import { finalizeProjectMount } from '../project/finalize-mount.js';
import type { RegisteredTool } from './types.js';

export const FindProjectInputSchema = z.object({
  name: z.string().min(1).max(200),
  limit: z.number().int().min(1).max(30).default(10),
});

export const FindProjectOutputSchema = z.object({
  query: z.string(),
  hits: z.array(
    z.object({
      displayName: z.string(),
      rootPath: z.string(),
      score: z.number(),
    }),
  ),
  rootsSearched: z.array(z.string()),
});

export const findProjectDeclaration: ToolDeclaration = {
  name: 'find_project',
  description:
    'Search the user home (and configured roots) for a project folder by name. Use when no project is selected or the user names a repo. Returns candidate absolute paths — then call select_project.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 32_000,
};

export const findProjectTool: RegisteredTool<
  typeof FindProjectInputSchema,
  typeof FindProjectOutputSchema
> = {
  declaration: findProjectDeclaration,
  inputSchema: FindProjectInputSchema,
  outputSchema: FindProjectOutputSchema,
  async execute(input, ctx) {
    const roots = await projectSearchRoots();
    const hits = await findProjectsByName(input.name, {
      limit: input.limit,
      signal: ctx.signal,
    });
    return FindProjectOutputSchema.parse({
      query: input.name,
      hits,
      rootsSearched: roots,
    });
  },
};

export const SelectProjectInputSchema = z.object({
  path: z.string().min(1).optional(),
  name: z.string().min(1).max(200).optional(),
});

export const SelectProjectOutputSchema = z.object({
  selected: z.boolean(),
  project: z
    .object({
      id: z.string(),
      displayName: z.string(),
      rootPath: z.string(),
    })
    .optional(),
  playbook: z
    .object({
      briefPath: z.string().optional(),
      workflowCount: z.number().int().nonnegative(),
      cache: z.enum(['hit', 'built', 'none']),
    })
    .optional(),
  ambiguous: z
    .array(
      z.object({
        displayName: z.string(),
        rootPath: z.string(),
        score: z.number(),
      }),
    )
    .optional(),
  message: z.string(),
});

export const selectProjectDeclaration: ToolDeclaration = {
  name: 'select_project',
  description:
    'Mount a project as the active workspace by absolute path, or by unique folder name (searches home). After this succeeds, project tools and the project playbook (AGENTS.md / workflows) become available. A short ready cue is spoken when TTS is up.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 20_000,
  maxOutputBytes: 16_000,
};

export const selectProjectTool: RegisteredTool<
  typeof SelectProjectInputSchema,
  typeof SelectProjectOutputSchema
> = {
  declaration: selectProjectDeclaration,
  inputSchema: SelectProjectInputSchema,
  outputSchema: SelectProjectOutputSchema,
  async execute(input, ctx) {
    let target = input.path?.trim() ?? '';
    if (target === '' && input.name) {
      const hits = await findProjectsByName(input.name, { limit: 10, signal: ctx.signal });
      if (hits.length === 0) {
        return SelectProjectOutputSchema.parse({
          selected: false,
          message: `No folder named "${input.name}" under the search roots. Ask the user for an absolute path or try find_project.`,
        });
      }
      if (hits.length > 1 && hits[0]!.score === hits[1]!.score) {
        return SelectProjectOutputSchema.parse({
          selected: false,
          ambiguous: hits,
          message: `Several folders match "${input.name}". Ask which path to use, then call select_project with path.`,
        });
      }
      // Prefer unique exact basename match; otherwise top score if clearly ahead.
      const best = hits[0]!;
      const second = hits[1];
      if (second && best.score < 100 && best.score - second.score < 20) {
        return SelectProjectOutputSchema.parse({
          selected: false,
          ambiguous: hits.slice(0, 5),
          message: `Ambiguous match for "${input.name}". Confirm a path with the user.`,
        });
      }
      target = best.rootPath;
    }
    if (target === '') {
      return SelectProjectOutputSchema.parse({
        selected: false,
        message: 'Provide path or name.',
      });
    }

    const result = await selectProject(ctx.store, target);
    await rememberProjectRecent(result.project.rootPath, result.project.displayName);
    const finalized = await finalizeProjectMount(ctx.store, result.project);
    ctx.onEvent?.({
      type: 'project.ready',
      projectId: result.project.id,
      displayName: result.project.displayName,
      playbook: finalized.summary,
    });

    return SelectProjectOutputSchema.parse({
      selected: true,
      project: {
        id: result.project.id,
        displayName: result.project.displayName,
        rootPath: result.project.rootPath,
      },
      playbook: finalized.summary,
      message: `Mounted project ${result.project.displayName}. Playbook ${finalized.summary.cache} (${String(finalized.summary.workflowCount)} workflows). Ready cue spoken if TTS is available — greet briefly and wait for the user's next ask; do not re-discover the repo.`,
    });
  },
};

export async function listRecentsForUi(): Promise<Awaited<ReturnType<typeof loadProjectRecents>>> {
  return loadProjectRecents();
}
