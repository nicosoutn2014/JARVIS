# Subagents via chat → harness (Fase 12)

Chat and voice are the primary clients of the agent harness. Jarvis orchestrates;
specialists execute domain work; Jarvis synthesizes a short spoken reply.

## Flow

```text
User (chat/voice)
  → Jarvis (runChat)
    → tool: delegate (mode=async by default — see jobs-fase13.md)
      → job queued → runAgentExecutor in background
    ← { jobId } immediately
  → Jarvis ACK only (short spoken reply)
  → later: job.completed → TTS + chat notice with the result
```

Sync `delegate` still exists for tests/debug. Specialists:
`coding | architecture | discovery | stats | documentation | spec | web`.

Specialists **cannot** call `delegate`. Recursive agent-to-agent calls are denied
by allowlist.

## Agents

| id | UI label | Role | Default profile | Effective model |
| ---- | -------- | ---- | --------------- | --------------- |
| `jarvis` | Jarvis | Orchestrate + synthesize | `opencode-kimi` (Go) → local | `kimi-k2.7-code` (override: `JARVIS_MODEL_PROFILE=opencode-grok` → `grok-4.5`) |
| `coding` | Developer | Code changes / tests / git | `opencode-kimi` (Go) → local | same override as Jarvis |
| `architecture` | Architecture | Read-only structure | `jarvis-local` | `qwen2.5-coder:7b-instruct` |
| `discovery` | Discovery | Brain + grounded files | `opencode-deepseek-free` (Zen) → local | `deepseek-v4-flash-free` |
| `stats` | Stats | Local metrics (git/logs/brain) | `opencode-deepseek-free` (Zen) → local | `deepseek-v4-flash-free` |
| `documentation` | Documentation | Docs drafts | `opencode-deepseek-free` (Zen) → local | `deepseek-v4-flash-free` |
| `spec` | Spec | SDD under `specs/` only | `opencode-kimi` (Go) → local | `kimi-k2.7-code` |
| `web` | Web | Public research via `browser_session` + `open_urls` (default browser) | `opencode-deepseek-free` (Zen) → local | `deepseek-v4-flash-free` |

Alias: `developer` → `coding` on `delegate`.

`web` has **no** project file/brain/memory tools — only `browser_session` (Level
3). Prompt forbids putting secrets or private project data in URLs.

## Multi-provider

`RoutingModelProvider` dispatches by `profile.provider` so one process can mix
Ollama and OpenCode. OpenCode profiles may set `baseUrl` per model: **Go**
(`…/zen/go/v1`) for Jarvis/Coding, **Zen** (`…/zen/v1`) for DeepSeek free
specialists. Missing `OPENCODE_API_KEY` falls back to `jarvis-fast` /
`jarvis-local` without crashing.

## Events

- `agent.delegated` `{ agentId, goal }`
- `agent.completed` `{ agentId, ok, summary? }`

Desktop roster (stage top-left) highlights the active agent from these events.
Mic on/off lives in the top bar (not the settings sidebar).

## Stats

See [stats-fase14.md](./stats-fase14.md). Collectors + `stats_snapshot` /
`stats_collect` / floating HUD. Secrets live under
`~/Library/Application Support/Jarvis/secrets/`.

## Related

- [harness-fase3.md](./harness-fase3.md)
- [personality-fase7.md](./personality-fase7.md)
- Agents: `agents/<id>/system.md`
