import type { ChatMessage, ChatRequest, ModelProfile } from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';

export const TITLE_SUMMARIZE_RULES = [
  'Write a short conversation title for a sidebar list (like ChatGPT Recents).',
  '3–6 words. Topic only — not the full question, not a sentence.',
  'No quotes, no trailing punctuation, no markdown, no "Chat about" / "Conversation about".',
  'Match the primary language of the USER messages (Spanish or English).',
  'Do not invent topics that are not in the THREAD.',
  'Reply with the title alone — nothing else.',
].join(' ');

const MAX_TITLE = 48;
const THREAD_TURNS = 8;
const THREAD_CHARS = 280;

const LEAD_IN =
  /^(please\s+|can you\s+|could you\s+|would you\s+|hey(?:\s+jarvis)?[,!]?\s+|hola(?:\s+jarvis)?[,!]?\s+|podr[ií]as?\s+|me\s+puedes\s+|quiero\s+que\s+|necesito\s+)/i;

export function heuristicConversationTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim() !== '');
  let raw = firstUser?.content.replace(/\s+/g, ' ').trim() || 'Saved conversation';
  raw = raw.replace(LEAD_IN, '').replace(/^¿+\s*/, '').replace(/[?？!！.]+$/g, '').trim();
  if (raw === '') raw = 'Saved conversation';
  if (raw.length <= MAX_TITLE) return raw;
  const cut = raw.slice(0, MAX_TITLE);
  const sp = cut.lastIndexOf(' ');
  return sp > 18 ? cut.slice(0, sp) : `${cut.slice(0, MAX_TITLE - 1)}…`;
}

function formatThreadForTitle(messages: ChatMessage[]): string {
  const lines: string[] = ['THREAD:'];
  const recent = messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim() !== '')
    .slice(0, THREAD_TURNS);
  for (const m of recent) {
    const role = m.role === 'user' ? 'USER' : 'JARVIS';
    let content = m.content.replace(/\s+/g, ' ').trim();
    if (content.length > THREAD_CHARS) content = `${content.slice(0, THREAD_CHARS - 1)}…`;
    lines.push(`${role}: ${content}`);
  }
  return lines.join('\n');
}

function cleanModelTitle(text: string, fallback: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  t = t.replace(/^["'«]|["'»]$/g, '').trim();
  t = t.replace(/[.!?…]+$/g, '').trim();
  if (t === '' || t.length > 80) return fallback;
  if (t.length > MAX_TITLE) {
    const cut = t.slice(0, MAX_TITLE);
    const sp = cut.lastIndexOf(' ');
    t = sp > 18 ? cut.slice(0, sp) : `${cut.slice(0, MAX_TITLE - 1)}…`;
  }
  return t;
}

export async function summarizeConversationTitle(options: {
  provider: ModelProvider;
  profile: ModelProfile;
  messages: ChatMessage[];
  signal?: AbortSignal;
}): Promise<string> {
  const fallback = heuristicConversationTitle(options.messages);
  const request: ChatRequest = {
    profileId: options.profile.id,
    messages: [
      { role: 'system', content: TITLE_SUMMARIZE_RULES },
      {
        role: 'user',
        content: 'Title this conversation:\n\n' + formatThreadForTitle(options.messages),
      },
    ],
    tools: [],
    timeoutMs: 20_000,
  };

  let text = '';
  try {
    for await (const ev of options.provider.chat(request, options.profile, {
      signal: options.signal ?? AbortSignal.timeout(20_000),
    })) {
      if (ev.type === 'text.delta') text += ev.text;
      if (ev.type === 'error') return fallback;
    }
  } catch {
    return fallback;
  }
  return cleanModelTitle(text, fallback);
}
