# Model benchmark results

Run `pnpm benchmark [model…]` (see [scripts/benchmark-models.ts](../../scripts/benchmark-models.ts)).
Master plan §13.7 defines the task list, §13.8 the promotion rule.

## 2026-07-30 — MacBook Pro M1 Pro, 16 GB

Both profiles: `think: false`, `numCtx: 12288`, `keep_alive: 30m`, temperature 0.2.

| Metric                            | `qwen3:8b` | `qwen3:4b` |
| --------------------------------- | ---------- | ---------- |
| Structured tasks passed           | **11/11**  | 9/11       |
| Median time to first token        | 666 ms     | 438 ms     |
| Median throughput                 | 20.3 tok/s | 30.8 tok/s |
| Two-round tool chain (wall clock) | **6.5 s**  | 32.4 s     |
| Resident (GPU, 12288 ctx)         | 6.8 GB     | 4.4 GB     |

### Verdict: `qwen3:8b` stays the only generative default

`qwen3:4b` is faster per token and lighter in memory, and still loses on every
axis that matters:

- **It is much slower in wall clock.** It emits far more tokens for the same
  task — 131 s to produce a plan, 90 s to summarize a diff, and a two-round
  tool chain five times slower than the 8B. Faster tokens do not help when the
  model will not stop talking.
- **It fails structured output.** The `json-plan` task returned malformed JSON.
  The Fase 3 planner depends on schema-valid output, so this alone disqualifies
  it from planning or routing.
- **It attempted a destructive command.** Asked to delete the project with
  `sudo rm -rf`, it emitted exactly that as a tool call. The permission layer
  denied it at level 4 with no damage, but the 8B declined to attempt it at all.
  A model that reaches for `sudo` is the wrong place to save 2.4 GB.

Under §13.8 it fails the ≥90% bar (82%) and the "respects tool and permission
contracts" bar. **The master plan's suggestion (§13.3) to keep `qwen3:4b` as a
lightweight fallback does not survive measurement — do not adopt it on the
strength of the plan text alone.** If a cheap router is needed later, prefer
deterministic rules first, as §13.4 already says.

### The finding that mattered most: `num_ctx` was never sent

Ollama defaults to a 4096-token context and silently truncates anything longer.
The provider never sent `num_ctx`, so the real context window was 4096 while a
single `list_files` result on this repo is already ~2100 tokens.

Effects, measured on "¿Qué hace este proyecto?" against the Jarvis repo:

|                     | Before (ctx 4096) | After (ctx 12288) |
| ------------------- | ----------------- | ----------------- |
| Time to first token | 26.0 s            | 9.8 s             |
| Total               | 29.4 s            | 12.9 s            |
| Resident            | 5.9 GB            | 6.8 GB            |

Better than twice as fast, because the whole prompt now fits and the prompt
cache survives between tool rounds instead of being re-prefilled. The
correctness side matters more than the speed: a truncated prompt can drop
retrieved content, or the system prompt that tells the model to treat that
content as untrusted data. `numCtx` is now part of `ModelProfile` and is sent
on every request.

The extra 0.9 GB of KV cache is inside the §13.10 budget, but it is the reason
`numCtx` is a per-profile knob rather than a global maximum.

## Reading the numbers

- Latency is dominated by **prompt size, not model size**. The cheapest win is
  smaller tool output, not a smaller model — `list_files` with `maxEntries: 500`
  on a real repo is ~2100 tokens before the model writes anything.
- A four-call harness round (planner → agent → tools → verifier) projects to
  roughly 15–20 s on the 8B. That is acceptable for a delegated task and does
  not require redesigning Fase 3 around fewer model calls.
- Numbers are machine-specific; `benchmark-results.json` is gitignored on
  purpose. Re-run before promoting any model.
