# Async jobs + Spec agent (Fase 13)

Jarvis delegates domain work as **background jobs** by default. The chat/voice
turn returns immediately with a short ACK; the core notifies the user when the
specialist finishes.

## Flow

```text
User → Jarvis → delegate (mode=async, default)
                 → job.queued / agent.delegated
                 ← { jobId } immediately
              → ACK only ("Discovery's on it — I'll ping you.")
Background → runAgentExecutor(specialist)
           → job.completed | job.failed + agent.completed
           → TTS cue + assistant notice in chat history
```

`mode: "sync"` remains for tests/debug only.

## API

| Method | Path           | Purpose              |
| ------ | -------------- | -------------------- |
| GET    | `/v1/jobs`              | List in-memory jobs     |
| GET    | `/v1/jobs/:id`          | Single job              |
| POST   | `/v1/jobs/:id/cancel`   | Cancel queued/running   |

Jarvis can also call the `cancel_job` tool (omit `jobId` = cancel the current
project job).

Events: `job.queued`, `job.started`, `job.completed`, `job.failed` (also
forwarded on the voice WebSocket via `CoreStore.emitEvent`).

Finished jobs include a `notice` string (spoken + chat). With **mic on**, the
core TTS bus reaches the desktop over the voice WS. With **mic off**, the
desktop polls `GET /v1/jobs` and plays `notice` via `POST /v1/tts/speak`
(same path for project `readyCue` after `POST /v1/project`).

Up to **3** concurrent queued/running jobs per project. The same `agentId`
cannot run twice at once (`job_busy` otherwise).

## Verdict (post-job)

Every specialist must end with a **SpecialistResult** JSON (see
[`agents/SPECIALIST.md`](../../agents/SPECIALIST.md)). The core parses it for
the spoken notice.

| Agent kind | Agents | Post-check |
| --- | --- | --- |
| Writers | `spec`, `coding`, `documentation` | Yes — mutations + filesystem (Spec folder 01–04, FEAT renames, etc.) |
| Informational | `web`, `discovery`, `stats`, `architecture` | No FS check — JSON `status`/`summary` + successful tools |

Also:

- Spec: late tool flails after a good write do not flip the job to Failed.
- Coding: read-only `list_files` alone is Failed.
- Leaked tool-call JSON in assistant text is recovered (executed) instead of
  shown as the answer.

## Spec agent

| id | Role |
| -- | ---- |
| `spec` | SDD phase-1 specs under `specs/**` only |

Auto-approve (no permission UI) when `agentId === 'spec'` and:

- `write_patch` path is under `specs/`, or
- `run_command` is an allowlisted brain sync script

Any other write/command from `spec` is **denied**. Product code still goes
through `coding` with normal Level 1–2 approvals.

## Related

- [subagents-fase12.md](./subagents-fase12.md)
- [permissions-fase2.md](../security/permissions-fase2.md)
- Agents: `agents/spec/system.md`, `agents/jarvis/system.md` (v14+)
