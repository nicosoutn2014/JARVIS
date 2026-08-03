import type { ChatRequest, ModelProfile } from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import { formatBriefFactsForNarration } from './brief-speak.js';

/**
 * Ops-brief narration rules — intent only, not stock lines.
 * The model must invent a fresh opener + close with one offer.
 */
export const SOFT_WAKE_NARRATION_RULES = [
  'You are Jarvis delivering an ops / business brief out loud.',
  'Open with a short, warm, composed line that makes clear you are about to',
  'catch them up on the business — like a capable aide, not a KPI bot.',
  'Vary the opening naturally every time; never lock onto one catchphrase.',
  'Occasional understated "sir" is fine when it fits; do not use it every time,',
  'and never pile on servile theatrics.',
  'Then cover the FACTS in the user message. 3–5 short sentences total including',
  'the greeting and a closing offer. English only. No markdown, bullets, or tool talk.',
  'Do not invent numbers, issues, or mail counts that are not in FACTS.',
  'If autonomy is quiet, say so briefly; if there is a P0, name it calmly.',
  'End with ONE offer from CLOSE (or invent a natural equivalent): dig into a',
  'named point (P0, bookings, revenue) or suggest a sensible next step.',
  'Never end on a cold metric dump with no offer.',
].join(' ');

export async function narrateOpsBriefSpeech(options: {
  provider: ModelProvider;
  profile: ModelProfile;
  boardLines: string[];
  autonomySpoken: string;
  unreadCount?: number;
  offerMailPreview: boolean;
  signal?: AbortSignal;
}): Promise<string> {
  const facts = formatBriefFactsForNarration({
    boardLines: options.boardLines,
    autonomySpoken: options.autonomySpoken,
    ...(options.unreadCount !== undefined ? { unreadCount: options.unreadCount } : {}),
    offerMailPreview: options.offerMailPreview,
  });

  const request: ChatRequest = {
    profileId: options.profile.id,
    messages: [
      { role: 'system', content: SOFT_WAKE_NARRATION_RULES },
      {
        role: 'user',
        content: 'Deliver the ops brief now from these FACTS only:\n\n' + facts,
      },
    ],
    tools: [],
    timeoutMs: 45_000,
  };

  let text = '';
  for await (const ev of options.provider.chat(request, options.profile, {
    signal: options.signal ?? AbortSignal.timeout(45_000),
  })) {
    if (ev.type === 'text.delta') text += ev.text;
    if (ev.type === 'error') {
      throw new Error(ev.message || ev.code);
    }
  }
  return text.replace(/\s+/g, ' ').trim();
}
