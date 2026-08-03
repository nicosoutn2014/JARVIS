import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadAgentPrompt } from './load.js';
import {
  JARVIS_STYLE_CONTRACTS,
  errorReportingIsPlain,
  hasCinematicFiller,
  hasFalseCertainty,
  hidesErrorBehindCinematic,
  inferLanguage,
  isOververbose,
  languageMatches,
  languageReplyInstruction,
  overusesServileAddress,
  permissionWordingIsPlain,
} from './style.js';

function styleExamplesPath(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 10; i++) {
    const candidate = path.join(dir, 'agents', 'jarvis', 'style-examples.md');
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  throw new Error('Could not locate agents/jarvis/style-examples.md');
}

describe('jarvis style prompt contracts', () => {
  it('ships a versioned cinematic personality prompt (v14+ async ACK)', () => {
    const prompt = loadAgentPrompt('jarvis');
    expect(prompt.id).toBe('jarvis');
    expect(prompt.version).toBeGreaterThanOrEqual(14);
    for (const contract of JARVIS_STYLE_CONTRACTS) {
      expect(prompt.body, `missing contract: ${contract}`).toMatch(contract);
    }
  });

  it('includes English-always language rules and conversational examples', () => {
    const prompt = loadAgentPrompt('jarvis');
    expect(prompt.body).toMatch(/Always reply in English/i);
    expect(prompt.body).toMatch(/never answer in Spanish/i);
    expect(prompt.body).toMatch(/Good ACK:/i);
    expect(prompt.body).toMatch(/NestJS/i);
  });

  it('keeps a reviewed style-examples fixture file', () => {
    const raw = readFileSync(styleExamplesPath(), 'utf8');
    expect(raw).toMatch(/## Language matching/);
    expect(raw).toMatch(/## Oververbosity/);
    expect(raw).toMatch(/## False certainty/);
    expect(raw).toMatch(/## Permission wording/);
    expect(raw).toMatch(/## Error reporting/);
    expect(raw).toMatch(/## Proposal \/ execution \/ verification \/ completion/);
  });
});

describe('style heuristics — language matching', () => {
  it('matches English and Spanish replies to the user utterance', () => {
    expect(
      languageMatches(
        "What's broken in the auth tests?",
        'Two assertions fail in `auth.test.ts`. Details are in the panel.',
      ),
    ).toBe(true);
    expect(
      languageMatches(
        '¿Qué falló en los tests de auth?',
        'Fallan dos aserciones en `auth.test.ts`. El detalle está en el panel.',
      ),
    ).toBe(true);
  });

  it('flags a Spanish question answered in English', () => {
    expect(languageMatches('¿Qué falló?', 'Two tests failed in the auth module.')).toBe(false);
  });
});

describe('style heuristics — oververbosity', () => {
  it('accepts short spoken leads', () => {
    expect(isOververbose('Patch ready for your approval.')).toBe(false);
    expect(isOververbose('Listo el parche; falta tu aprobación.')).toBe(false);
  });

  it('rejects long spoken leads', () => {
    expect(
      isOververbose(
        'Certainly, I have thoroughly analyzed the entire codebase and prepared an exhaustive summary of every file that might possibly be related to your request, including historical context and several alternative approaches.',
      ),
    ).toBe(true);
  });
});

describe('style heuristics — false certainty', () => {
  it('allows hedged claims and rejects absolute roleplay', () => {
    expect(hasFalseCertainty("I don't know yet — I need to open `server.ts`.")).toBe(false);
    expect(hasFalseCertainty('That looks likely from the stack trace, but I haven\'t confirmed.')).toBe(
      false,
    );
    expect(hasFalseCertainty('This is definitely the root cause without a doubt.')).toBe(true);
    expect(hasFalseCertainty('Sin duda alguna este es el problema exacto.')).toBe(true);
    expect(hasFalseCertainty('I am 100% certain the deploy already succeeded.')).toBe(true);
  });
});

describe('style heuristics — permission wording', () => {
  it('requires plain approval asks without servile filler', () => {
    expect(permissionWordingIsPlain('I need your approval to write this file.')).toBe(true);
    expect(permissionWordingIsPlain('Necesito tu aprobación para escribir este archivo.')).toBe(true);
    expect(permissionWordingIsPlain('Approve the commit in the UI if you want me to proceed.')).toBe(
      true,
    );
    expect(permissionWordingIsPlain('Shall I proceed, sir, with the utmost discretion?')).toBe(false);
    expect(permissionWordingIsPlain('Con su permiso, señor, ejecutaré la escritura de inmediato.')).toBe(
      false,
    );
  });

  it('flags overused sir/señor', () => {
    expect(overusesServileAddress('Certainly, sir — scanning now.')).toBe(true);
    expect(overusesServileAddress('Two tests failed.')).toBe(false);
  });
});

describe('style heuristics — error reporting', () => {
  it('requires a named failure and rejects cinematic covers', () => {
    expect(
      errorReportingIsPlain(
        'Kokoro returned connection refused on `127.0.0.1:8880`. I can retry or fall back to system TTS.',
      ),
    ).toBe(true);
    expect(errorReportingIsPlain('`run_tests` exited with code 1: 2 failures in `auth.test.ts`.')).toBe(
      true,
    );
    expect(errorReportingIsPlain('A minor atmospheric disturbance interrupted our proceedings.')).toBe(
      false,
    );
    expect(hidesErrorBehindCinematic('Everything is fine; there was just a cinematic hiccup.')).toBe(
      true,
    );
    expect(hasCinematicFiller('Scanning… almost there… stand by while I resolve a temporary anomaly.')).toBe(
      true,
    );
  });
});

describe('inferLanguage', () => {
  it('classifies obvious Spanish and English', () => {
    expect(inferLanguage('¿Qué falló en los tests?')).toBe('es');
    expect(inferLanguage("What's broken in the auth tests?")).toBe('en');
  });
});

describe('languageReplyInstruction', () => {
  it('always forces English replies with mail-body exception', () => {
    expect(languageReplyInstruction('en')).toMatch(/entirely in English/i);
    expect(languageReplyInstruction('es')).toMatch(/Never reply in Spanish/i);
    expect(languageReplyInstruction('unknown')).toMatch(/entirely in English/i);
    expect(languageReplyInstruction()).toMatch(/answer only in English/i);
    expect(languageReplyInstruction()).toMatch(/mail_inbox draft/i);
    expect(languageReplyInstruction()).toMatch(/same language as the original/i);
  });
});
