'use client';

// Shared speak/stop for the Speak button and auto-speak.
// Tries the server voice (/api/voice: ElevenLabs or Sybil if configured),
// falls back to the phone/browser's built-in speechSynthesis (free, no key).

let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;
let generation = 0;

export function cleanForSpeech(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_#>`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stopSpeaking() {
  generation++;
  try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
  if (currentAudio) {
    try { currentAudio.pause(); } catch { /* noop */ }
    currentAudio = null;
  }
  if (currentUrl) {
    try { URL.revokeObjectURL(currentUrl); } catch { /* noop */ }
    currentUrl = null;
  }
}

function pickVoice(): SpeechSynthesisVoice | null {
  try {
    const voices = window.speechSynthesis.getVoices() || [];
    const en = voices.filter((v) => /^en/i.test(v.lang));
    const female = en.find((v) =>
      /female|zira|samantha|karen|moira|fiona|serena|aria|jenny|google us english/i.test(v.name),
    );
    return female || en[0] || voices[0] || null;
  } catch {
    return null;
  }
}

function speakWithBrowser(text: string, gen: number, onDone: () => void) {
  if (!('speechSynthesis' in window)) { onDone(); return; }
  // Chrome/Android cut long utterances; speak in sentence-sized chunks.
  const chunks = text.match(/[^.!?…]+[.!?…]*\s*/g)?.map((c) => c.trim()).filter(Boolean) || [text];
  const queue: string[] = [];
  for (const c of chunks) {
    if (c.length <= 220) queue.push(c);
    else for (let i = 0; i < c.length; i += 220) queue.push(c.slice(i, i + 220));
  }
  let i = 0;
  const next = () => {
    if (gen !== generation || i >= queue.length) { if (gen === generation) onDone(); return; }
    const u = new SpeechSynthesisUtterance(queue[i++]);
    const v = pickVoice();
    if (v) u.voice = v;
    u.lang = v?.lang || 'en-US';
    u.rate = 1;
    u.pitch = 1;
    u.onend = next;
    u.onerror = next;
    window.speechSynthesis.speak(u);
  };
  next();
}

export async function speakText(
  rawText: string,
  opts?: { onStart?: () => void; onDone?: () => void; onProvider?: (p: string) => void },
): Promise<void> {
  const text = cleanForSpeech(rawText).slice(0, 4000);
  const onDone = opts?.onDone || (() => {});
  if (!text) { onDone(); return; }
  stopSpeaking();
  const gen = generation;
  opts?.onStart?.();
  try {
    const r = await fetch('/api/voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (gen !== generation) return;
    if (r.ok) {
      const blob = await r.blob();
      if (gen !== generation) return;
      if (blob.size > 0) {
        opts?.onProvider?.(r.headers.get('x-voice-provider') || 'server');
        const url = URL.createObjectURL(blob);
        currentUrl = url;
        const audio = new Audio(url);
        currentAudio = audio;
        audio.onended = () => { if (gen === generation) { stopSpeaking(); onDone(); } };
        audio.onerror = () => { if (gen === generation) speakWithBrowser(text, gen, onDone); };
        await audio.play();
        return;
      }
    }
    // 501 = no server voice configured; any other failure also falls back.
    opts?.onProvider?.('browser');
    speakWithBrowser(text, gen, onDone);
  } catch {
    if (gen !== generation) return;
    opts?.onProvider?.('browser');
    speakWithBrowser(text, gen, onDone);
  }
}
