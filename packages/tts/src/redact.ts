/**
 * Keep secrets out of spoken output.
 *
 * Even with a local synthesizer there is no network egress to worry about, but
 * speech is still an output channel: a key read aloud is a key disclosed to
 * everyone in the room, and to anything recording. Redaction runs on the final
 * text before synthesis.
 *
 * Errs toward over-redacting. A spoken "[redacted]" is a small annoyance; a
 * spoken credential is not recoverable.
 */

interface Rule {
  readonly name: string;
  readonly pattern: RegExp;
}

const RULES: readonly Rule[] = [
  // Provider-prefixed keys: sk-…, ghp_…, xoxb-…, AKIA…
  { name: 'prefixed-key', pattern: /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g },
  { name: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { name: 'slack-token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  // Authorization headers and bearer tokens.
  { name: 'bearer', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi },
  // JWTs.
  { name: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  // PEM blocks.
  {
    name: 'private-key-block',
    pattern: /-----BEGIN[^-]{0,40}PRIVATE KEY-----[\s\S]*?-----END[^-]{0,40}PRIVATE KEY-----/g,
  },
  // Assignments whose name says secret: API_KEY=…, password: "…", token = …
  {
    name: 'secret-assignment',
    pattern:
      /\b(?:api[_-]?key|secret|token|password|passwd|pwd|private[_-]?key|access[_-]?key|auth)\b\s*[:=]\s*("[^"\n]{4,}"|'[^'\n]{4,}'|[^\s,;]{4,})/gi,
  },
  // Long opaque hex or base64 runs (hashes, raw keys).
  { name: 'long-hex', pattern: /\b[0-9a-f]{40,}\b/gi },
];

export interface RedactionResult {
  text: string;
  /** Number of substitutions made, for auditing. */
  count: number;
  /** Rule names that matched, for auditing. Never includes the matched value. */
  rules: string[];
}

const PLACEHOLDER = '[redacted]';

export function redactForSpeech(input: string): RedactionResult {
  let text = input;
  let count = 0;
  const rules: string[] = [];

  for (const rule of RULES) {
    text = text.replace(rule.pattern, (match) => {
      count += 1;
      if (!rules.includes(rule.name)) rules.push(rule.name);
      // For assignments keep the name so the sentence still parses when spoken.
      if (rule.name === 'secret-assignment') {
        const separator = match.includes('=') ? '=' : ':';
        const name = match.split(separator)[0] ?? '';
        return `${name}${separator} ${PLACEHOLDER}`;
      }
      return PLACEHOLDER;
    });
  }

  return { text, count, rules };
}
