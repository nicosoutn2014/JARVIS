import { describe, expect, it } from 'vitest';
import {
  buildBrainToc,
  buildLobbyContext,
  buildProjectContext,
  inferSpecialistAgentId,
  lastAssistantOfferedWebHandoff,
  lastAssistantSpecialistHandoff,
  looksLikeFakeDelegateAck,
  looksLikeSpecialistHandoffOffer,
  specialistDelegateGoal,
  specialistDelegateNudgeMessage,
  asyncDelegateFinishMessage,
  looksLikeAccessDenial,
  looksLikeScriptRunDenial,
  looksLikeMissingSpecialistOutput,
  looksLikeOutputRecall,
  scriptRunNudgeMessage,
  specialistOutputNudgeMessage,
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

describe('buildLobbyContext', () => {
  it('allows reopening chat attachments without a project', () => {
    const text = buildLobbyContext();
    expect(text).toMatch(/read_attachment/);
    expect(text).toMatch(/find_project, select_project, and read_attachment/);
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

describe('specialist handoff detectors', () => {
  it('maps UI names to delegate agentIds', () => {
    expect(inferSpecialistAgentId("Shall I send that to Developer?")).toBe('coding');
    expect(inferSpecialistAgentId('Spec for a City filter.')).toBe('spec');
    expect(inferSpecialistAgentId('Hand this to Documentation')).toBe('documentation');
  });

  it('treats confirm questions as offers, not fake ACKs', () => {
    const offer = 'Got it — Spec for a City filter on the Chef screen. Shall I send that to Spec?';
    expect(looksLikeSpecialistHandoffOffer(offer)).toBe(true);
    expect(looksLikeFakeDelegateAck(offer)).toBe(false);
  });

  it('flags spoken ACKs that never called delegate', () => {
    expect(looksLikeFakeDelegateAck("Sure thing — Spec's on the FIX; I'll ping you.")).toBe(true);
    expect(looksLikeFakeDelegateAck("Developer's on it — I'll ping you when the patch is ready.")).toBe(
      true,
    );
    expect(looksLikeFakeDelegateAck('Board looks quiet today.')).toBe(false);
  });

  it('treats yes / retry after an offer as a pending handoff', () => {
    expect(userAffirmsHandoff('reintentalo')).toBe(true);
    expect(userAffirmsHandoff('retry')).toBe(true);
    expect(
      lastAssistantSpecialistHandoff([
        {
          role: 'assistant',
          content: 'Got it — Spec for FEAT-109. Shall I send that to Spec?',
        },
      ]),
    ).toEqual({ kind: 'offer', agentId: 'spec' });
    expect(
      lastAssistantSpecialistHandoff([
        {
          role: 'assistant',
          content: "Sure thing — Developer's on it. I'll ping you.",
        },
      ]),
    ).toEqual({ kind: 'claim', agentId: 'coding' });
  });

  it('pulls the prior user request as the delegate goal after dale', () => {
    expect(
      specialistDelegateGoal(
        [
          { role: 'user', content: 'Write a Spec for the City filter on Chef.' },
          { role: 'assistant', content: 'Shall I send that to Spec?' },
          { role: 'user', content: 'dale' },
        ],
        'dale',
      ),
    ).toMatch(/City filter/);
    expect(
      specialistDelegateGoal(
        [
          { role: 'user', content: 'Write a Spec for the City filter on Chef.' },
          { role: 'assistant', content: "Sure thing — Spec's on it." },
          {
            role: 'user',
            content: specialistDelegateNudgeMessage({
              agentId: 'spec',
              goal: 'Write a Spec for the City filter on Chef.',
            }),
          },
        ],
        'dale',
      ),
    ).toMatch(/City filter/);
    expect(
      specialistDelegateGoal(
        [
          { role: 'user', content: 'Write a Spec for the City filter on Chef.' },
          {
            role: 'user',
            content: specialistDelegateNudgeMessage({ agentId: 'spec', goal: 'nudge' }),
          },
        ],
        specialistDelegateNudgeMessage({ agentId: 'spec', goal: 'nudge' }),
      ),
    ).toMatch(/City filter/);
    expect(specialistDelegateNudgeMessage({ agentId: 'spec', goal: 'draft FEAT-109' })).toMatch(
      /agentId="spec"/,
    );
  });

  it('builds a close-the-turn ACK only for async delegate results', () => {
    expect(
      asyncDelegateFinishMessage({
        ok: true,
        mode: 'async',
        agentId: 'spec',
        jobId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toMatch(/Spec's working/);
    expect(
      asyncDelegateFinishMessage({
        ok: false,
        mode: 'async',
        agentId: 'coding',
      }),
    ).toMatch(/Developer is already busy/);
    expect(
      asyncDelegateFinishMessage({
        ok: true,
        mode: 'sync',
        agentId: 'spec',
        jobId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toBeUndefined();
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

describe('looksLikeMissingSpecialistOutput', () => {
  it('flags the dossier-has-no-JSON lecture', () => {
    expect(
      looksLikeMissingSpecialistOutput(
        'The actual extracted JSON is not stored anywhere I can read directly, so I can\'t show it in the HUD yet.',
      ),
    ).toBe(true);
    expect(
      looksLikeMissingSpecialistOutput(
        'I don\'t have the actual JSON output in memory. The dossier only records that the extractor ran, not its return value.',
      ),
    ).toBe(true);
    expect(looksLikeMissingSpecialistOutput('Remito 390 is in the HUD.')).toBe(false);
    expect(specialistOutputNudgeMessage()).toMatch(/session_dossier/);
  });
});

describe('looksLikeOutputRecall', () => {
  it('detects show-it / HUD / JSON follow-ups', () => {
    expect(looksLikeOutputRecall('show it')).toBe(true);
    expect(looksLikeOutputRecall('if you already have the output just show it')).toBe(true);
    expect(looksLikeOutputRecall('mostrame el json en el HUD')).toBe(true);
    expect(looksLikeOutputRecall('hola')).toBe(false);
  });
});

describe('looksLikeScriptRunDenial', () => {
  it('flags the cannot-run-scripts lecture', () => {
    expect(
      looksLikeScriptRunDenial(
        'But since I cannot run code, I can guide you through the exact commands.',
      ),
    ).toBe(true);
    expect(looksLikeScriptRunDenial('I can add a quick test runner at scripts/test_extract.py')).toBe(
      true,
    );
    expect(scriptRunNudgeMessage()).toMatch(/read_attachment/);
    expect(looksLikeScriptRunDenial('Remito 390: GLP, 120 kg.')).toBe(false);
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
