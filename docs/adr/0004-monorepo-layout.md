# ADR 0004 — pnpm monorepo layout with shared contracts

**Status:** accepted · **Date:** 2026-07-30

## Context

Jarvis spans a desktop app, a core service, future mobile web client, agents,
and tools. They must share types and schemas without drift, and the harness
must validate every boundary crossing.

## Decision

- pnpm workspaces: `apps/*`, `services/*`, `packages/*` (later `agents/*`,
  `tools/*` as they materialize — packages are created when needed, not
  speculatively).
- `packages/contracts` holds Zod schemas as the **single source of truth** for
  session, project, events, tool calls/results, permissions, and audit
  entries. Runtime validation at boundaries, inferred static types everywhere.
- Strict TypeScript (`tsconfig.base.json`), ESLint flat config with
  type-checked rules, Prettier, Vitest.

## Consequences

- UI, core, and future clients cannot disagree about payload shapes without a
  failing build or a failing parse.
- Adding a package has a fixed recipe: package.json, tsconfig extending the
  base config, and tests.
- Conventional commits; ADRs live in `docs/adr` and are numbered.
