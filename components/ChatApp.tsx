'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

type Msg = { id: string; role: string; content: string };
type Conv = { id: string; title?: string; preview?: string };

export default function ChatApp({ initialSettings, initialUser }: any) {
  const settings = initialSettings ?? {};
  const companionName = typeof settings.companionName === 'string' && settings.companionName ? settings.companionName : 'Ava';
  const [convs, setConvs] = useState<Conv[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [imageSize, setImageSize] = useState('1024x1024');
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const voiceInputBaseRef = useRef('');

  async function load(): Promise<Conv[]> {
    try {
      const r = await fetch('/api/conversations', { cache: 'no-store' });
      if (!r.ok) return [];
      const d = await r.json().catch(() => ({}));
      const list = Array.isArray(d?.conversations) ? d.conversations : [];
      setConvs(list);
      return list;
    } catch {
      return [];
    }
  }

  useEffect(() => {
    let cancelled = false;
    load().then((l) => {
      if (!cancelled && l[0]?.id) setActive(l[0].id);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!active) { setMsgs([]); return; }
    let cancelled = false;
    fetch('/api/conversations/' + active, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        const list = Array.isArray(d?.conversation?.messages) ? d.conversation.messages : [];
        setMsgs(list.filter((m: any) => m && typeof m.content === 'string'));
      })
      .catch(() => { if (!cancelled) setMsgs([]); });
    return () => { cancelled = true; };
  }, [active]);

  useEffect(() => {
    try { bottom.current?.scrollIntoView({ behavior: 'smooth' }); } catch { /* noop */ }
  }, [msgs]);

  useEffect(() => {
    try { setVoiceEnabled(localStorage.getItem('voiceEnabled') === 'true'); } catch { /* noop */ }
    return () => {
      recognitionRef.current?.abort?.();
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    };
  }, []);

  function toggleVoice() {
    const enabled = !voiceEnabled;
    setVoiceEnabled(enabled);
    try { localStorage.setItem('voiceEnabled', String(enabled)); } catch { /* noop */ }
    if (!enabled && typeof window !== 'undefined') window.speechSynthesis?.cancel();
  }

  function speak(messageId: string, text: string) {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const cleanText = text
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[#*_`>[\]()]/g, '')
      .trim();
    if (!cleanText) return;
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find((voice) => /^en/i.test(voice.lang));
    if (preferred) utterance.voice = preferred;
    setSpeakingId(messageId);
    window.speechSynthesis.speak(utterance);
  }

  function toggleListening() {
    if (listening) {
      recognitionRef.current?.stop?.();
      setListening(false);
      return;
    }
    if (typeof window === 'undefined') return;
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError('Voice input is not supported by this browser.');
      return;
    }
    voiceInputBaseRef.current = input;
    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.onresult = (event: any) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      const base = voiceInputBaseRef.current;
      const separator = base && !/\s$/.test(base) ? ' ' : '';
      setInput(base + separator + transcript);
    };
    recognition.onerror = (event: any) => {
      setListening(false);
      if (event?.error && event.error !== 'no-speech') setError('Voice input failed: ' + event.error);
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
      setError('');
    } catch {
      setError('Could not start voice input.');
      setListening(false);
    }
  }

  async function send() {
    const text = input.trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);
    setError('');
    const aid = 'a' + Date.now();
    const uid = 'u' + Date.now();
    setMsgs((m) => [...m, { id: uid, role: 'user', content: text }, { id: aid, role: 'assistant', content: '' }]);
    try {
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: active, message: text }),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d?.error || 'Failed');
      }
      const nid = r.headers.get('x-conversation-id');
      if (!r.body) throw new Error('No response stream');
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let full = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        full += dec.decode(value, { stream: true });
        setMsgs((m) => m.map((x) => (x.id === aid ? { ...x, content: full } : x)));
      }
      if (voiceEnabled) speak(aid, full);
      await load();
      if (nid && nid !== active) setActive(nid);
      if (settings.memoryEnabled && (nid || active)) {
        fetch('/api/memories/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId: nid || active }),
        }).catch(() => {});
      }
    } catch (e: any) {
      setError(e?.message || 'Failed');
      setInput(text);
      setMsgs((m) => m.filter((x) => x.id !== aid && x.id !== uid));
    } finally {
      setSending(false);
    }
  }

  async function generate() {
    const text = input.trim();
    if (!text || generating || sending) return;
    setInput('');
    setGenerating(true);
    setError('');
    const aid = 'a' + Date.now();
    const uid = 'u' + Date.now();
    setMsgs((m) => [...m, { id: uid, role: 'user', content: 'Generate an image: ' + text }, { id: aid, role: 'assistant', content: 'Generating image…' }]);
    try {
      const r = await fetch('/api/images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: active, prompt: text, size: imageSize }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || 'Image generation failed');
      setMsgs((m) => m.map((x) => (x.id === aid ? { ...x, content: '![Generated image](' + d.imageUrl + ')' } : x)));
      await load();
      if (d.conversationId && d.conversationId !== active) setActive(d.conversationId);
    } catch (e: any) {
      setError(e?.message || 'Image generation failed');
      setInput(text);
      setMsgs((m) => m.filter((x) => x.id !== aid && x.id !== uid));
    } finally {
      setGenerating(false);
    }
  }

  if (!initialUser?.ageConfirmedAt) {
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <div className="card text-center">
          <h1 className="text-xl">Adults only</h1>
          <button
            className="btn btn-primary mt-4"
            onClick={async () => {
              await fetch('/api/auth/confirm-age', { method: 'POST' }).catch(() => null);
              location.reload();
            }}
          >
            I am 18+
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="flex h-dvh overflow-hidden">
      {open && <div className="fixed inset-0 bg-black/60 z-30 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed lg:static z-40 h-full w-80 bg-[#100b17] border-r border-white/10 p-3 transition-transform ${open ? '' : '-translate-x-full'} lg:translate-x-0`}>
        <button className="btn btn-primary w-full" onClick={() => { setActive(null); setMsgs([]); setOpen(false); }}>+ New chat</button>
        <div className="mt-3 space-y-1 overflow-y-auto">
          {convs.map((c) => (
            <div key={c.id} className="flex">
              <button className="flex-1 text-left px-3 py-2 rounded-xl hover:bg-white/5" onClick={() => { setActive(c.id); setOpen(false); }}>
                <div className="truncate text-sm">{c.title || 'Conversation'}</div>
                <div className="truncate text-xs text-zinc-500">{c.preview || ''}</div>
              </button>
              <button
                aria-label="Delete"
                onClick={async () => {
                  if (confirm('Delete?')) {
                    await fetch('/api/conversations/' + c.id, { method: 'DELETE' }).catch(() => null);
                    if (active === c.id) setActive(null);
                    load();
                  }
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
          <Link className="btn btn-ghost" href="/memories">Memories</Link>
          <Link className="btn btn-ghost" href="/settings">Settings</Link>
          <button
            className="btn btn-ghost"
            onClick={async () => {
              await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
              location.href = '/login';
            }}
          >
            Logout
          </button>
        </div>
        <button
          className="btn btn-ghost w-full mt-2 text-xs"
          onClick={async () => {
            if (confirm('Delete ALL history?')) {
              await fetch('/api/conversations', { method: 'DELETE' }).catch(() => null);
              setActive(null);
              load();
            }
          }}
        >
          Clear all history
        </button>
      </aside>
      <main className="flex-1 flex flex-col min-w-0">
        <header className="flex items-center gap-3 px-4 py-3 border-b border-white/10">
          <button className="btn btn-ghost lg:hidden" onClick={() => setOpen(true)}>☰</button>
          <h1 className="font-semibold">{companionName}</h1>
          <button
            className={`btn btn-ghost ml-auto ${voiceEnabled ? 'border-rose-400/60 text-rose-300' : ''}`}
            onClick={toggleVoice}
            aria-pressed={voiceEnabled}
            title={voiceEnabled ? 'Turn spoken replies off' : 'Turn spoken replies on'}
          >
            {voiceEnabled ? '🔊 Voice on' : '🔇 Voice off'}
          </button>
        </header>
        <section className="flex-1 overflow-y-auto px-4 py-6">
          <div className="max-w-3xl mx-auto space-y-4">
            {msgs.length === 0 && (
              <p className="text-center text-zinc-400 py-16">Hi, I&apos;m {companionName}. What&apos;s on your mind?</p>
            )}
            {msgs.map((m) => (
              <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex'}>
                <div className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm ${m.role === 'user' ? 'bg-rose-600' : 'bg-white/10'}`}>
                  {(() => {
                    const img = m.content.match(/^!\[Generated image\]\((\/api\/images\/[A-Za-z0-9_-]+)\)$/);
                    if (img) return (
                      <span className="block">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={img[1]} alt={'Image from ' + companionName} className="max-w-full rounded-xl" />
                        <a className="mt-2 inline-block text-xs underline" href={img[1]} download>Download image</a>
                      </span>
                    );
                    return (
                      <div>
                        {m.role === 'assistant' && m.content && (
                          <button
                            className="float-right ml-3 mb-1 rounded-full px-2 py-1 text-xs hover:bg-white/10"
                            onClick={() => {
                              if (speakingId === m.id) {
                                window.speechSynthesis?.cancel();
                                setSpeakingId(null);
                              } else {
                                speak(m.id, m.content);
                              }
                            }}
                            aria-label={speakingId === m.id ? 'Stop speaking' : 'Speak this reply'}
                            title={speakingId === m.id ? 'Stop speaking' : 'Speak this reply'}
                          >
                            {speakingId === m.id ? '⏹' : '🔊'}
                          </button>
                        )}
                        {m.content || '…'}
                      </div>
                    );
                  })()}
                </div>
              </div>
            ))}
            <div ref={bottom} />
          </div>
        </section>
        {error && <p className="text-red-300 text-sm px-4">{error}</p>}
        <div className="p-3 border-t border-white/10">
          <div className="max-w-3xl mx-auto flex gap-2">
            <textarea
              className="input flex-1"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
              }}
              placeholder={'Message ' + companionName + ' — or describe an image and tap Image'}
            />
            <button
              className={`btn btn-ghost ${listening ? 'border-red-400/70 bg-red-500/20 text-red-200' : ''}`}
              onClick={toggleListening}
              aria-pressed={listening}
              title={listening ? 'Stop voice input' : 'Start voice input'}
            >
              {listening ? '● Listening' : '🎤'}
            </button>
            <select aria-label="Image size" className="input !w-auto" value={imageSize} onChange={(e) => setImageSize(e.target.value)}>
              <option value="1024x1024">Square</option>
              <option value="1024x1536">Portrait</option>
              <option value="1536x1024">Wide</option>
            </select>
            <button className="btn btn-ghost" disabled={generating || sending || !input.trim()} onClick={generate} title="Generate an image from your text">
              {generating ? 'Generating…' : '🖼 Image'}
            </button>
            <button className="btn btn-primary" disabled={sending || generating || !input.trim()} onClick={send}>Send</button>
          </div>
        </div>
      </main>
    </div>
  );
}
