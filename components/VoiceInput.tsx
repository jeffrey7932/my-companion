'use client';
import { useEffect, useRef, useState } from 'react';

// Mic input via the browser's Web Speech API (Chrome/Android). No server, no key.
// Transcript is appended to the message box; user still taps Send.
export default function VoiceInput({
  onResult,
  onError,
}: {
  onResult: (text: string) => void;
  onError?: (msg: string) => void;
}) {
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(true);
  const recRef = useRef<any>(null);

  useEffect(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    setSupported(!!SR);
    return () => { try { recRef.current?.stop(); } catch { /* noop */ } };
  }, []);

  function toggle() {
    if (listening) {
      try { recRef.current?.stop(); } catch { /* noop */ }
      setListening(false);
      return;
    }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      onError?.('Mic dictation is not supported in this browser. Chrome on Android works.');
      return;
    }
    const rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      const transcript = e?.results?.[0]?.[0]?.transcript;
      if (transcript) onResult(String(transcript).trim());
    };
    rec.onerror = (e: any) => {
      setListening(false);
      if (e?.error && e.error !== 'aborted' && e.error !== 'no-speech') {
        onError?.('Mic error: ' + e.error + (e.error === 'not-allowed' ? ' — allow microphone permission.' : ''));
      }
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      onError?.('Mic could not start. Try again.');
    }
  }

  return (
    <button
      type="button"
      className={'btn ' + (listening ? 'btn-primary' : 'btn-ghost')}
      onClick={toggle}
      disabled={!supported}
      title={supported ? 'Talk instead of typing' : 'Mic dictation not supported in this browser'}
      aria-label={listening ? 'Stop listening' : 'Talk instead of typing'}
    >
      {listening ? '⏹ Listening…' : '🎤 Talk'}
    </button>
  );
}
