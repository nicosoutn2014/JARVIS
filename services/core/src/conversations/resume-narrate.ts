import type { ChatMessage, ChatRequest, ModelProfile } from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';

/**
 * Resume open — take the reins from the parked thread, not a cold “ready” ping.
 */
export const RESUME_NARRATION_RULES = [
  'You are Jarvis. The user just reopened a pinned conversation.',
  'You already have the thread as working memory; speak the opening out loud.',
  'Take the reins: name what you were working on, where you left off, and offer',
  'a concrete next step — then invite them to steer or take over.',
  'Shape (one short spoken paragraph, 2–5 sentences):',
  '(1) pick up the topic naturally (“Let’s pick up…”, “Where we left…” — vary it),',
  '(2) one concrete checkpoint from the transcript (decision, open question, last plan),',
  '(3) one useful suggestion OR ask if they want to lead.',
  'English only. No markdown, bullets, tool talk, or “I’ve reloaded the chat”.',
  'Do not invent facts, metrics, or commitments that are not in the THREAD.',
  'If the thread is thin, still open with the title/topic and a sensible next move.',
].join(' ');

const MAX_TURNS = 12;
const MAX_CHARS_PER_MSG = 420;

export function formatTranscriptForResume(options: {
  title: string;
  messages: ChatMessage[];
}): string {
  const lines: string[] = [`TITLE: ${options.title.trim() || 'Saved conversation'}`, 'THREAD:'];
  const recent = options.messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim() !== '')
    .slice(-MAX_TURNS);
  for (const m of recent) {
    const role = m.role === 'user' ? 'USER' : 'JARVIS';
    let content = m.content.replace(/\s+/g, ' ').trim();
    if (content.length > MAX_CHARS_PER_MSG) {
      content = `${content.slice(0, MAX_CHARS_PER_MSG - 1)}…`;
    }
    lines.push(`${role}: ${content}`);
  }
  return lines.join('\n');
}

/** Heuristic open when the model is unavailable. */
export function fallbackResumeSpeech(options: {
  title: string;
  messages: ChatMessage[];
}): string {
  const title = options.title.trim() || 'that thread';
  const lastUser = [...options.messages]
    .reverse()
    .find((m) => m.role === 'user' && m.content.trim() !== '');
  const lastAssistant = [...options.messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.content.trim() !== '');
  const checkpoint =
    lastAssistant?.content.replace(/\s+/g, ' ').trim().slice(0, 160) ||
    lastUser?.content.replace(/\s+/g, ' ').trim().slice(0, 160) ||
    '';
  if (checkpoint) {
    return (
      `Let's pick up “${title}”. We left off around: ${checkpoint}` +
      (checkpoint.endsWith('.') ? '' : '.') +
      ' I can suggest a next step, or you can steer — your call.'
    );
  }
  return (
    `Let's pick up “${title}”. I've got the thread loaded — want me to propose ` +
    'where we go next, or would you rather start?'
  );
}

export async function narrateResumeSpeech(options: {
  provider: ModelProvider;
  profile: ModelProfile;
  title: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
}): Promise<string> {
  const thread = formatTranscriptForResume({
    title: options.title,
    messages: options.messages,
  });
  const request: ChatRequest = {
    profileId: options.profile.id,
    messages: [
      { role: 'system', content: RESUME_NARRATION_RULES },
      {
        role: 'user',
        content:
          'Open the resumed conversation out loud from this THREAD only:\n\n' + thread,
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
