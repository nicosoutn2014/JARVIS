import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@jarvis/contracts';
import {
  MODEL_HISTORY_TURNS,
  historyHasAttachmentExtract,
  needsHeavyProjectContext,
  trimHistoryForModel,
} from './prompt-budget.js';

function turn(n: number): ChatMessage[] {
  return [
    { role: 'user', content: `user-${String(n)} ask about topic ${String(n)}` },
    { role: 'assistant', content: `jarvis-${String(n)} reply about topic ${String(n)}` },
  ];
}

describe('needsHeavyProjectContext', () => {
  it('skips ACKs, greetings, and dale', () => {
    expect(needsHeavyProjectContext('dale')).toBe(false);
    expect(needsHeavyProjectContext('hola')).toBe(false);
    expect(needsHeavyProjectContext('ok')).toBe(false);
    expect(needsHeavyProjectContext('yes')).toBe(false);
  });

  it('keeps dossier context for show-it / output recall', () => {
    expect(needsHeavyProjectContext('show it')).toBe(true);
    expect(needsHeavyProjectContext('if you already have the output just show it')).toBe(true);
  });

  it('keeps extract / remito / real project asks', () => {
    expect(needsHeavyProjectContext('Extraé los campos del remito de este PDF')).toBe(true);
    expect(needsHeavyProjectContext('What is the refund window?')).toBe(true);
  });
});

describe('historyHasAttachmentExtract', () => {
  it('detects attached-file markers in prior turns', () => {
    expect(
      historyHasAttachmentExtract([
        { role: 'user', content: '[Attached files]\n- remito.pdf' },
        { role: 'assistant', content: 'Got it.' },
      ]),
    ).toBe(true);
    expect(
      historyHasAttachmentExtract([{ role: 'user', content: 'Attached: remito.pdf (12 KB)' }]),
    ).toBe(true);
  });

  it('matches a slice of the stored brief when history already quoted it', () => {
    const brief = 'Proveedor ACME SA — remito 00002-00000390 — total 18420.50 ARS';
    expect(
      historyHasAttachmentExtract(
        [{ role: 'assistant', content: `Last extract:\n${brief}` }],
        brief,
      ),
    ).toBe(true);
    expect(historyHasAttachmentExtract([{ role: 'user', content: 'hola' }], brief)).toBe(false);
  });
});

describe('trimHistoryForModel', () => {
  it('keeps short histories untouched', () => {
    const history = [...turn(1), ...turn(2)];
    expect(trimHistoryForModel(history)).toEqual(history);
  });

  it(`keeps the last ${String(MODEL_HISTORY_TURNS)} turns and folds older ones`, () => {
    const history = Array.from({ length: 10 }, (_, i) => turn(i + 1)).flat();
    const trimmed = trimHistoryForModel(history);
    expect(trimmed[0]?.role).toBe('system');
    expect(trimmed[0]?.content).toMatch(/Earlier in this chat/);
    expect(trimmed[0]?.content).toMatch(/User: user-1 /);
    expect(trimmed[0]?.content).toMatch(/Jarvis: jarvis-4 /);
    expect(trimmed[0]?.content).not.toMatch(/user-5 /);
    const recent = trimmed.slice(1);
    expect(recent).toHaveLength(MODEL_HISTORY_TURNS * 2);
    expect(recent[0]?.content).toMatch(/user-5 /);
    expect(recent.at(-1)?.content).toMatch(/jarvis-10 /);
  });

  it('clips long older lines and caps the summary block', () => {
    const long = 'x'.repeat(400);
    const history: ChatMessage[] = [
      { role: 'user', content: long },
      { role: 'assistant', content: 'ok' },
      ...Array.from({ length: 6 }, (_, i) => turn(i + 10)).flat(),
    ];
    const trimmed = trimHistoryForModel(history);
    expect(trimmed[0]?.content.length).toBeLessThanOrEqual(1_200);
    expect(trimmed[0]?.content).toMatch(/User: x{80}…/);
  });
});
