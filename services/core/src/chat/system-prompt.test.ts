import { describe, expect, it } from 'vitest';
import {
  buildBrainToc,
  buildProjectContext,
  lastAssistantOfferedWebHandoff,
  looksLikeAccessDenial,
  looksLikeColdOpsDump,
  looksLikeMissingWebCapability,
  looksLikeNoInfoClaim,
  looksLikeTechnicalDump,
  looksLikeVagueAnswer,
  shouldNudgeProjectTools,
  userAffirmsHandoff,
  userAsksForWebResearch,
  webDelegateNudgeMessage,
} from './system-prompt.js';

describe('buildProjectContext', () => {
  it('states tool access and brain details when indexed', () => {
    const text = buildProjectContext('clicknchef-workspace', '/tmp/proj', {
      brainPath: 'brain',
      noteCount: 227,
    });
    expect(text).toMatch(/never claim you lack access/i);
    expect(text).toMatch(/knowledge base .*is indexed/i);
    expect(text).toMatch(/227 notes/);
    expect(text).toMatch(/brain_search/);
    expect(text).toMatch(/DICTIONARY/i);
  });

  it('notes when no brain is mounted', () => {
    const text = buildProjectContext('x', '/tmp/x');
    expect(text).toMatch(/No brain index/);
  });

  it('appends playbook text when provided', () => {
    const text = buildProjectContext('x', '/tmp/x', undefined, 'Workflows: cc-spec');
    expect(text).toMatch(/Workflows: cc-spec/);
  });
});

describe('buildBrainToc', () => {
  const notes = [
    { path: 'index.md', title: 'Index', tags: [], degree: 40 },
    { path: 'Changes-Index.md', title: 'Changes Index', tags: [], degree: 30 },
    { path: 'moc/Notifications.md', title: 'Notifications MOC', tags: [], degree: 12 },
    { path: 'concepts/Cancellation-Policy.md', title: 'Cancellation Policy', tags: [], degree: 9 },
    { path: 'concepts/Terms-Of-Service.md', title: 'Terms Of Service', tags: [], degree: 5 },
    { path: 'features/FEAT-100.md', title: 'FEAT-100', tags: [], degree: 2 },
  ];

  it('lists hubs and a per-area map, never note bodies', () => {
    const toc = buildBrainToc(notes);
    expect(toc).toMatch(/TABLE OF CONTENTS/i);
    // Hubs surfaced explicitly.
    expect(toc).toMatch(/index\.md/);
    expect(toc).toMatch(/moc\/Notifications\.md/);
    // Areas with counts.
    expect(toc).toMatch(/concepts\/ \(2\)/);
    expect(toc).toMatch(/Cancellation Policy/);
    // moc/ is a hub, so it is not also listed as an area folder.
    expect(toc).not.toMatch(/\bmoc\/ \(/);
  });

  it('is bounded by maxChars and empty for no notes', () => {
    expect(buildBrainToc([])).toBe('');
    const big = Array.from({ length: 500 }, (_, i) => ({
      path: `concepts/Note-${i}.md`,
      title: `Note number ${i} with a longish title`,
      tags: [],
      degree: i,
    }));
    expect(buildBrainToc(big, 800).length).toBeLessThanOrEqual(820);
  });
});

describe('shouldNudgeProjectTools', () => {
  it('skips greetings and nudges real questions', () => {
    expect(shouldNudgeProjectTools('hola')).toBe(false);
    expect(shouldNudgeProjectTools('gracias')).toBe(false);
    expect(shouldNudgeProjectTools('¿Cuáles son las cancellation policies?')).toBe(true);
    expect(shouldNudgeProjectTools('What is the refund window?')).toBe(true);
  });
});

describe('web research handoff detection', () => {
  it('detects internet asks and skips prior-result questions', () => {
    expect(userAsksForWebResearch('buscá en internet las últimas novedades de AI')).toBe(true);
    expect(userAsksForWebResearch('another search on the web about payments')).toBe(true);
    expect(userAsksForWebResearch('what did web find earlier?')).toBe(false);
  });

  it('detects false no-browser refusals and confirm-asks', () => {
    expect(
      looksLikeMissingWebCapability(
        "I don't have browser tools myself — want me to hand this to Web?",
      ),
    ).toBe(true);
    expect(looksLikeMissingWebCapability('Board looks quiet today.')).toBe(false);
  });

  it('treats yes after a Web offer as an affirm', () => {
    expect(userAffirmsHandoff('dale')).toBe(true);
    expect(userAffirmsHandoff('yes, please')).toBe(true);
    expect(
      lastAssistantOfferedWebHandoff([
        {
          role: 'assistant',
          content: 'I cannot browse the web myself. Shall I delegate to Web?',
        },
      ]),
    ).toBe(true);
    expect(webDelegateNudgeMessage('busca noticias')).toMatch(/delegate/);
  });
});

describe('looksLikeAccessDenial', () => {
  it('flags false refusals in ES and EN', () => {
    expect(looksLikeAccessDenial('No tengo acceso a los archivos del proyecto.')).toBe(true);
    expect(looksLikeAccessDenial("I don't have access to the project files.")).toBe(true);
    expect(
      looksLikeAccessDenial(
        "I don't have access to specific project files or notes about consolation policies.",
      ),
    ).toBe(true);
    // Curly apostrophe from some models
    expect(looksLikeAccessDenial('I don\u2019t have access to the files.')).toBe(true);
    expect(looksLikeAccessDenial('La política de cancelación es de 48h.')).toBe(false);
  });
});

describe('looksLikeNoInfoClaim', () => {
  it('flags a fake "I searched and found nothing" without a real refusal', () => {
    // The exact shape the local model produced without calling any tool.
    expect(
      looksLikeNoInfoClaim(
        'Después de buscar en la base de conocimientos del proyecto, no encontré ninguna nota específica sobre las políticas de cancelación.',
      ),
    ).toBe(true);
    expect(
      looksLikeNoInfoClaim("I don't have any specific information about cancellation policies."),
    ).toBe(true);
    expect(looksLikeNoInfoClaim("I couldn't find any notes on that topic.")).toBe(true);
    expect(looksLikeNoInfoClaim('No hay información específica sobre cancelaciones.')).toBe(true);
    // A real answer that happens to mention finding must not trip it.
    expect(
      looksLikeNoInfoClaim('La ventana de cancelación es de 48h según terms-and-conditions.es.md.'),
    ).toBe(false);
  });
});

describe('looksLikeVagueAnswer', () => {
  it('flags empty "there is info" replies', () => {
    expect(
      looksLikeVagueAnswer('The project has various information about cancellation policies.'),
    ).toBe(true);
    expect(
      looksLikeVagueAnswer('Hay información varia sobre políticas de cancelación en el brain.'),
    ).toBe(true);
    expect(
      looksLikeVagueAnswer(
        'Cancelación: ventana de 48h; refund 50% si el chef cancela (`concepts/Cancellation-Policy.md`).',
      ),
    ).toBe(false);
  });
});

describe('looksLikeColdOpsDump', () => {
  it('flags metric-only briefs and accepts warm ones with an offer', () => {
    expect(
      looksLikeColdOpsDump(
        '0 bookings this week, down 100% vs last week. Revenue $0 today. No failed payments today. One P0 on Sentry: REACT-NATIVE-2R.',
      ),
    ).toBe(true);
    expect(
      looksLikeColdOpsDump(
        "Quiet board today — zero bookings this week and revenue flat at $0. There's a P0 on Sentry, REACT-NATIVE-2R. Want me to dig into that, or pick another line?",
      ),
    ).toBe(false);
  });
});

describe('looksLikeTechnicalDump', () => {
  it('flags long bullet-stack answers and accepts short conversational ones', () => {
    const dump = [
      'The specialist returned empty, so I checked package.json.',
      '',
      'Core stack:',
      '- NestJS 11',
      '- mongoose 8',
      '- mercadopago ^2.8.0',
      '- See Dockerfile and deploy-mp-integration.sh for more.',
    ].join('\n');
    expect(looksLikeTechnicalDump(dump)).toBe(true);
    expect(
      looksLikeTechnicalDump(
        'It runs on NestJS with MongoDB and the Mercado Pago SDK. Auth uses JWT plus an internal token for Click and Chef.',
      ),
    ).toBe(false);
  });
});
