/**
 * Redact secrets from command/service logs before they reach the model or UI.
 * Same threat model as TTS redaction — logs are an output channel.
 */

interface Rule {
  readonly name: string;
  readonly pattern: RegExp;
}

const RULES: readonly Rule[] = [
  { name: 'prefixed-key', pattern: /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g },
  { name: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { name: 'slack-token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'bearer', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi },
  { name: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  {
    name: 'private-key-block',
    pattern: /-----BEGIN[^-]{0,40}PRIVATE KEY-----[\s\S]*?-----END[^-]{0,40}PRIVATE KEY-----/g,
  },
  {
    name: 'secret-assignment',
    pattern:
      /\b(?:api[_-]?key|secret|token|password|passwd|pwd|private[_-]?key|access[_-]?key|auth)\b\s*[:=]\s*("[^"\n]{4,}"|'[^'\n]{4,}'|[^\s,;]{4,})/gi,
  },
  { name: 'long-hex', pattern: /\b[0-9a-f]{40,}\b/gi },
];

const PLACEHOLDER = '[redacted]';

export interface LogRedactionResult {
  text: string;
  count: number;
  rules: string[];
}

export function redactLogs(input: string): LogRedactionResult {
  let text = input;
  let count = 0;
  const rules: string[] = [];

  for (const rule of RULES) {
    text = text.replace(rule.pattern, (match) => {
      count += 1;
      if (!rules.includes(rule.name)) rules.push(rule.name);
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
