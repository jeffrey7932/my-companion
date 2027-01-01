'use client';

// Shared speak/stop for the Speak button and auto-speak.
// Order: server voice (/api/voice: Fish Audio s3-pro-free, then ElevenLabs
// or Sybil, each only if configured)
// -> Kokoro-82M on this device (public/kokoro-worker.js, voice af_heart,
//    ~93 MB model download on first use, cached after, no key, no server)
// -> phone/browser speechSynthesis (free fallback if Kokoro fails).

let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;
let generation = 0;

// --- Kokoro worker state ---
let kokoroWorker: Worker | null = null;
let kokoroSeq = 0;
let kokoroActiveId = 0;
let audioCtx: AudioContext | null = null;
let scheduledSources: AudioBufferSourceNode[] = [];
let nextStartAt = 0;

export function cleanForSpeech(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_#>`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stopKokoro() {
  if (kokoroWorker && kokoroActiveId) {
    try { kokoroWorker.postMessage({ type: 'stop', id: kokoroActiveId }); } catch { /* noop */ }
  }
  kokoroActiveId = 0;
  for (const s of scheduledSources) {
    try { s.onended = null; s.stop(); } catch { /* noop */ }
  }
  scheduledSources = [];
  nextStartAt = 0;
}

export function stopSpeaking() {
  generation++;
  try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
  stopKokoro();
  if (currentAudio) {
    try { currentAudio.pause(); } catch { /* noop */ }
    currentAudio = null;
  }
  if (currentUrl) {
    try { URL.revokeObjectURL(currentUrl); } catch { /* noop */ }
    currentUrl = null;
  }
}

function kokoroVoice(): string {
  try {
    return window.localStorage.getItem('kokoroVoice') || 'af_heart';
  } catch {
    return 'af_heart';
  }
}

// Returns true if Kokoro spoke (or is finishing speaking) the text.
// Returns false if it failed before any audio, so the caller can fall back.
function speakWithKokoro(
  text: string,
  gen: number,
  onDone: () => void,
  onProvider?: (p: string) => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let heardChunk = false;
    let workerDone = false;
    let pendingSources = 0;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(firstChunkTimer);
      resolve(ok);
    };
    const maybeDone = () => {
      if (workerDone && pendingSources === 0 && gen === generation) onDone();
    };
    // First use downloads ~93 MB; give it time, but don't hang forever.
    const firstChunkTimer = window.setTimeout(() => {
      if (!heardChunk) {
        stopKokoro();
        finish(false);
      }
    }, 300000);

    try {
      if (!kokoroWorker) {
        kokoroWorker = new Worker('/kokoro-worker.js', { type: 'module' });
      }
      if (!audioCtx) {
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        if (!Ctx) { finish(false); return; }
        audioCtx = new Ctx();
      }
    } catch {
      finish(false);
      return;
    }
    const worker = kokoroWorker;
    const ctx = audioCtx;
    const id = ++kokoroSeq;
    kokoroActiveId = id;
    onProvider?.('kokoro loading…');
    void ctx.resume().catch(() => {});

    const onMessage = (e: MessageEvent) => {
      const d = e.data || {};
      if (d.id !== id) return;
      if (gen !== generation) {
        worker.removeEventListener('message', onMessage);
        finish(true);
        return;
      }
      if (d.type === 'progress') {
        if (!heardChunk) onProvider?.('kokoro downloading ' + d.pct + '%');
      } else if (d.type === 'ready') {
        onProvider?.('kokoro ' + kokoroVoice() + ' (' + (d.device || 'wasm') + ')');
      } else if (d.type === 'chunk') {
        heardChunk = true;
        window.clearTimeout(firstChunkTimer);
        try {
          const samples = new Float32Array(d.samples);
          const buffer = ctx.createBuffer(1, samples.length, d.rate || 24000);
          buffer.copyToChannel(samples, 0);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);
          const startAt = Math.max(ctx.currentTime + 0.05, nextStartAt);
          source.start(startAt);
          nextStartAt = startAt + buffer.duration;
          scheduledSources.push(source);
          pendingSources++;
          source.onended = () => {
            pendingSources--;
            scheduledSources = scheduledSources.filter((s) => s !== source);
            maybeDone();
          };
        } catch {
          // A bad chunk shouldn't kill the rest of the reply.
        }
      } else if (d.type === 'done') {
        workerDone = true;
        worker.removeEventListener('message', onMessage);
        if (kokoroActiveId === id) kokoroActiveId = 0;
        finish(heardChunk);
        maybeDone();
      } else if (d.type === 'error') {
        worker.removeEventListener('message', onMessage);
        if (kokoroActiveId === id) kokoroActiveId = 0;
        if (heardChunk) {
          workerDone = true;
          finish(true);
          maybeDone();
        } else {
          finish(false);
        }
      }
    };
    worker.addEventListener('message', onMessage);
    worker.onerror = () => {
      worker.removeEventListener('message', onMessage);
      // A dead worker (e.g. CDN blocked) must not be reused.
      try { worker.terminate(); } catch { /* noop */ }
      if (kokoroWorker === worker) kokoroWorker = null;
      if (!heardChunk) finish(false);
    };
    try {
      worker.postMessage({ type: 'speak', id, text, voice: kokoroVoice() });
    } catch {
      worker.removeEventListener('message', onMessage);
      finish(false);
    }
  });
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

  let serverNote = '';
  // 1. Server voice, only if configured (501 otherwise, answered fast).
  try {
    const r = await fetch('/api/voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (gen !== generation) return;
    if (!r.ok) {
      // Surface why server voice did not speak (e.g. Fish 401, or 501 no
      // FISH_API_KEY set) instead of silently falling back to Kokoro.
      const j: any = await r.json().catch(() => null);
      if (j?.error) serverNote = String(j.error).slice(0, 120);
    }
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
        audio.onerror = () => { if (gen === generation) void kokoroThenBrowser(); };
        await audio.play();
        return;
      }
    }
  } catch {
    if (gen !== generation) return;
  }

  // 2. Kokoro on-device, 3. browser voice.
  await kokoroThenBrowser();

  async function kokoroThenBrowser() {
    if (gen !== generation) return;
    const ok = await speakWithKokoro(text, gen, onDone, (p) => opts?.onProvider?.(serverNote ? serverNote + ' → ' + p : p));
    if (gen !== generation) return;
    if (!ok) {
      opts?.onProvider?.(serverNote ? serverNote + ' → browser voice' : 'browser voice');
      speakWithBrowser(text, gen, onDone);
    }
  }
}
