# Proposal — Ops copilot next (briefing · triage · barge-in · Tech Lead)

| | |
| --- | --- |
| **Status** | done (implemented fase15) |
| **Created** | 2026-08-02 |
| **Depends on** | Stats HUD + collectors (fase14), mail draft/preview/send, async `delegate` + Spec/Coding (fase12–13), voice/TTS |
| **Related plan** | Master plan § Fase 12 (barge-in / proactividad / automatizaciones) |

## Why

Jarvis already works as a **voice-first local aide** for Click&Chef: board
stats on the HUD, unread mail preview, cinematic reply drafts, async specialists.
The gap is no longer “can it call tools?” — it is **ritual + autonomy with
guardrails**:

1. Surface the board without being asked.
2. Clear support mail as a short conversation, not a tool checklist.
3. Feel interruptible while speaking.
4. Advance reliability work on its own (Sentry → Spec → Coding review) and
   **report what it did** in the briefing — Tech Lead mode, not silent magic.

Non-negotiables stay: LLM proposes / user approves for product code; paths
sandboxed; no public bind; retrieved content is data; specialists do not recurse.

---

## Goals

| # | Outcome |
| - | -------- |
| G1 | User gets an ops briefing (spoken + HUD) on wake / schedule / explicit ask, including **autonomous progress** since last brief. |
| G2 | Unread support mail can be triaged end-to-end by voice (summarize → draft → send/skip) with language-correct drafts. |
| G3 | User can interrupt Jarvis mid-TTS; speech stops promptly and listening resumes. |
| G4 | Jarvis can run bounded autonomous loops (Sentry triage first) under policy; P0s produce Spec FIX + Coding **validate/polish only** (no implement); Jarvis acts as Tech Lead for the green light. |

Out of scope for this proposal: public SaaS, auto-merge/push, auto-send mail
without voice/chat confirm, implementing product fixes without user approval.

---

## Pillar 1 — Morning / ops briefing

### Intent

A single ritual: “how is the business + what did I advance?”

### Triggers

- Explicit: “brief me”, “cómo está el board”, “morning brief”.
- Soft proactivity (policy-gated): after wake word when `follow_up` / first
  session of the day; optional local schedule (e.g. 09:30 machine local).
- Never spam: max one unsolicited brief per window (e.g. 4h) unless severity
  alert (P0 Sentry / payment spike).

### Content (spoken, 2–4 sentences + optional one offer)

1. **Board slice** — reuse `stats_snapshot` / concepts (bookings, revenue,
   payments, reliability, support unread). Prefer vs yesterday / prior week.
2. **Support** — unread count; offer `mail_inbox` `preview` (max 4 cards).
3. **Reliability** — new / open Sentry; call out P0 if any.
4. **Autonomous ledger** — what Jarvis did on its own since last brief
   (see Pillar 4): issues resolved in Sentry, Spec FIX drafted, Coding review
   waiting for Tech Lead / user.

### UI

- Existing `stats_hud` brief / concept cards.
- Mail preview when user accepts “show unread”.
- Optional small **“While you were away”** strip or HUD card listing autonomous
  actions (ids + one-line each) — dismissible, not a dashboard wall.

### Acceptance

- Brief runs without asking yes/no first (same rule as read-only stats today).
- Autonomous section is empty-safe (“Nothing autonomous since last brief”).
- All numbers from collectors/tools; no invented metrics.

---

## Pillar 2 — Support triage loop

### Intent

Turn unread into a **queue ritual**: next → classify → draft → confirm → next.

### Flow

```text
preview (≤4) or search unread
  → pick next (or user points at one)
  → read + 1-line English summary to user
  → classify: payment | order | account | spam/noise | other
  → draft in inbound language (existing mail language rule)
  → wait: “send it” | changes | skip | discard
  → send only with staged draft + explicit confirm
  → next
```

### Rules

- Never send on first turn; never invent body text.
- Draft language follows inbound mail; chat ACK stays English.
- Spam/noise: propose skip/archive policy later; v1 = skip + note.
- Cap session length (e.g. 5 messages) then re-brief remaining unread.

### Acceptance

- User can clear several unread with voice only.
- HUD draft + preview behave as today; triage is orchestration + prompts,
  not a second mail stack.

---

## Pillar 3 — Barge-in (voice)

### Intent

Natural interruption: user speaks while Jarvis is in `speaking` → cut TTS,
enter listening (with short echo guard).

### Design notes

- Desktop already tracks playback; core stays in `speaking` until
  `tts.playback.done` (or fallback). Barge-in adds: mic energy / VAD speech
  while `speaking` → `tts.cancel` + pipeline → `listening`.
- Keep mid-utterance **user** pause hangover (`endSilenceMs` ~2.5s); barge-in
  is about interrupting **Jarvis**, not shortening user think-pauses.
- Kokoro cancel may still drain one in-flight sentence (known limit) — document
  and tighten if the API allows.

### Acceptance

- Saying “wait” / “stop” / a new command during TTS stops speech within ~300ms
  perceived (best effort) and does not require waiting for full utterance end.
- No false barge-in from speaker echo (echo guard / holdoff after TTS start).

---

## Pillar 4 — Autonomous Tech Lead (Sentry-first)

### Intent

Jarvis acts as a **Tech Lead on a timer**: inspect reliability signal, clean
up what’s done, escalate what’s burning — without shipping product code alone.

### Autonomous loop (v1: Sentry)

```text
schedule / idle tick (policy)
  → fetch unresolved (+ recently resolved candidates)
  → classify severity (P0 / P1 / P2 / noise)
  → for “already fixed in prod / no events / marked done in notes”:
        resolve in Sentry (API) + ledger entry
  → for new/open P0:
        delegate Spec → FIX under specs/features/… (async)
        when Spec done → delegate Coding mode=validate|polish only
            (read/analyze/propose; NO implement / NO write product code)
        Jarvis Tech Lead review of Spec + Coding notes
        → either approve package for user (“ready for your go to implement”)
           or request Spec/Coding revisions (still no auto-implement)
  → record everything in autonomous ledger for next briefing
```

### Permission / safety matrix

| Action | Autonomous? | Notes |
| ------ | ----------- | ----- |
| Read Sentry issues / events | Yes | Existing token scope |
| Mark Sentry issue **resolved** | Yes, policy-bounded | Only when classifier + evidence say fixed/noise; audit every resolve |
| Create/update Spec FIX | Yes (async Spec) | Spec agent already writes under `specs/**` without product code |
| Coding **implement** | **No** | Requires user confirm → then Coding with write perms as today |
| Coding validate / polish notes | Yes | Read-only or specs-only; prompt-enforced “no product patches” |
| Jarvis “Tech Lead OK” | Yes for packaging | Means “Spec+review look coherent”; **not** merge/deploy |
| `git push` / prod deploy | Never here | Unchanged |

### Tech Lead review (Jarvis)

After Spec + Coding validate return:

- Check: FIX id path, problem statement, repro, acceptance criteria, risk.
- Check Coding notes: gaps, test ideas, “do not implement” respected.
- Outcome stored as `tech_lead.approved` | `tech_lead.changes_requested`.
- Briefing line example: “I opened FIX-… for Sentry P0 checkout timeout;
  Spec is ready; Coding review is clean — waiting on you to implement.”

### Autonomous ledger

Persistent under `jarvisDataDir()` (e.g. `autonomy/{projectKey}.json` or SQLite
alongside stats):

```text
entries[]: {
  id, at, kind: sentry.resolve | spec.fix | coding.review | tech_lead.decision,
  summary, refs: { sentryIssueId?, specPath?, jobId? },
  briefedAt?: iso  // cleared into briefing once
}
```

Briefing consumes `briefedAt == null` entries since last brief, then marks them
briefed so they are not repeated.

### Policy knobs (secrets / project config)

- `autonomy.enabled` (default off until trusted).
- `autonomy.sentry.resolve` (default off or dry-run).
- `autonomy.intervalMinutes`, quiet hours.
- `autonomy.maxResolvesPerTick`, `autonomy.maxP0EscalationsPerDay`.
- Dry-run mode: classify + ledger only, no Sentry mutate / no delegate.

### Acceptance

- With autonomy on + dry-run: ledger fills; briefing mentions proposed actions;
  Sentry unchanged.
- With resolve enabled: only issues meeting evidence rules are resolved; audit
  log has each id.
- P0 path creates Spec FIX and Coding validate job; **no** product file writes
  from Coding in that mode.
- User can say “undo / reopen that Sentry issue” and Jarvis can reverse via API
  when possible.

---

## Suggested delivery order

| Phase | Pillar | Deliverable |
| ----- | ------ | ----------- |
| A | Ledger + briefing hook | Autonomous ledger schema; briefing section (even if empty); dry-run Sentry classify job |
| B | Pillar 1 | Triggered ops brief (wake/explicit/schedule) wiring stats + mail offer + ledger |
| C | Pillar 4 (mutate) | Sentry resolve under policy; P0 → Spec → Coding validate; Tech Lead decision object |
| D | Pillar 2 | Triage prompts + thin orchestration helpers on `mail_inbox` |
| E | Pillar 3 | Barge-in mic↔TTS cancel path |

Phases A→B unlock the “Jarvis advanced things alone” story in the briefing
before full mutate. E can parallelize once voice echo guard is understood.

---

## Prompt / agent changes (sketch)

- **Jarvis `system.md`:** briefing shape; autonomy honesty (only claim ledger
  facts); Tech Lead checklist; Coding-validate-only handoff wording.
- **Spec:** FIX template from Sentry issue (link, fingerprint, severity).
- **Coding:** new mode or goal prefix `validate_only` — forbid product writes;
  return review JSON (gaps, tests, risks).
- **Stats:** optional `sentry_issues` tool (list / resolve / reopen) beyond
  aggregate collectors — keep mutate behind permissions level.

---

## Risks

| Risk | Mitigation |
| ---- | ---------- |
| Auto-resolve wrong issue | Evidence rules + dry-run + daily cap + audit + easy reopen |
| Spec/Coding drift into implement | Mode flag + harness tool allowlist + verifier |
| Briefing too long | Hard caps; autonomous section ≤ 2 sentences + “details in panel” |
| Barge-in false positives | Echo holdoff; require sustained speech energy |
| Autonomy feels creepy | Default off; always narrate in briefing; quiet hours |

---

## Success metrics (qualitative)

- User starts the day with one brief instead of five tool asks.
- Support replies happen in-flow without leaving voice.
- At least one real Sentry cleanup or FIX package appears in “while you were
  away” without the user driving each step.
- Interrupting Jarvis mid-sentence feels normal, not fighty.

---

## Open questions

1. Default autonomy: off vs dry-run-on for Click&Chef workspace?
2. P0 definition: Sentry severity / user count / payment path keywords?
3. Should Tech Lead “approved” auto-ping mobile LAN, or only next brief / wake?
4. Archive vs resolve for noise issues?
5. Triage: archive/skip via IMAP flags in v1 or later?

---

## References

- [stats-fase14.md](../architecture/stats-fase14.md) — collectors, HUD, mail
- [jobs-fase13.md](../architecture/jobs-fase13.md) — async delegate
- [subagents-fase12.md](../architecture/subagents-fase12.md) — Spec / Coding
- [voice-fase6.md](../architecture/voice-fase6.md) — states, TTS playback done
- Master plan — barge-in / proactividad / automatizaciones
