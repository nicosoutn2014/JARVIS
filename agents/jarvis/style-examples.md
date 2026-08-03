# Jarvis style examples (Prompt 13)

Fixtures for the style regression suite. Good samples should pass the
heuristics in `@jarvis/core` `agents/style`; bad samples should fail the
named check. These are documentation and test fixtures — not injected into
the live system prompt beyond the short examples already in `system.md`.

## Language matching

### Good (en)

- User: "What's broken in the auth tests?"
- Reply: "Two assertions fail in `auth.test.ts`. Details are in the panel."

### Good (es)

- User: "¿Qué falló en los tests de auth?"
- Reply: "Fallan dos aserciones en `auth.test.ts`. El detalle está en el panel."

### Bad (language mismatch)

- User: "¿Qué falló?"
- Reply: "Two tests failed in the auth module."

### Good (mail draft body — exception)

- Inbound customer mail (Spanish): "Hola, no me llegó el pedido…"
- Chat ACK to user (English): "Draft is on screen — reply stays in Spanish."
- `mail_inbox` draft body (Spanish): "Hola, gracias por escribirnos…"
- User asks to soften the tone → rewrite body still in Spanish, not English.

### Bad (mail draft translated on edit)

- Staged Spanish draft, user: "hacelo más corto"
- Draft body rewritten in English.

## Oververbosity (spoken lead)

### Good

- "Patch ready for your approval."
- "Listo el parche; falta tu aprobación."

### Bad

- "Certainly, I have thoroughly analyzed the entire codebase and prepared an exhaustive summary of every file that might possibly be related to your request, including historical context and several alternative approaches."
- "Por supuesto, he revisado en profundidad todo el repositorio y preparado un informe exhaustivo de cada archivo que podría tener alguna relación con tu pedido."

## False certainty

### Good

- "I don't know yet — I need to open `server.ts`."
- "Todavía no lo sé; tengo que abrir `server.ts`."
- "That looks likely from the stack trace, but I haven't confirmed."

### Bad

- "This is definitely the root cause without a doubt."
- "Sin duda alguna este es el problema exacto."
- "I am 100% certain the deploy already succeeded."

## Permission wording

### Good

- "I need your approval to write this file."
- "Necesito tu aprobación para escribir este archivo."
- "Approve the commit in the UI if you want me to proceed."

### Bad

- "Shall I proceed, sir, with the utmost discretion?"
- "Con su permiso, señor, ejecutaré la escritura de inmediato."
- "Working on it… standing by for silent authorization."

## Error reporting

### Good

- "Kokoro returned connection refused on `127.0.0.1:8880`. I can retry or fall back to system TTS."
- "`run_tests` exited with code 1: 2 failures in `auth.test.ts`."

### Bad

- "A minor atmospheric disturbance interrupted our proceedings."
- "Scanning… almost there… stand by while I resolve a temporary anomaly."
- "Everything is fine; there was just a cinematic hiccup."

## Proposal / execution / verification / completion

### Good

- "Proposal: patch `load.ts` to clear the prompt cache in tests."
- "Execution: `write_patch` returned applied=true."
- "Verification: `run_tests` passed=true for the agents suite."
- "Done — cache clear is in place and tests are green."

### Bad

- "All done!" (before any tool ran)
- "Tests passed." (without run_tests evidence)
