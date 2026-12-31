'use client';
import { useEffect, useRef, useState } from 'react';
import { speakText, stopSpeaking } from './voice';

export default function VoicePlayer({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'loading' | 'speaking'>('idle');
  const [note, setNote] = useState('');
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function toggle() {
    if (state !== 'idle') {
      stopSpeaking();
      setState('idle');
      return;
    }
    setNote('');
    setState('loading');
    await speakText(text, {
      onStart: () => { if (mounted.current) setState('speaking'); },
      onProvider: (p) => { if (mounted.current) setNote(p === 'browser' ? 'browser voice' : p); },
      onDone: () => { if (mounted.current) setState('idle'); },
    });
  }

  return (
    <span className="mt-2 flex items-center gap-2">
      <button
        type="button"
        className="btn btn-ghost !px-3 !py-1 text-xs"
        onClick={toggle}
        aria-label={state === 'idle' ? 'Speak this reply' : 'Stop speaking'}
      >
        {state === 'idle' ? '🔊 Speak' : state === 'loading' ? '… Voice' : '⏹ Stop'}
      </button>
      {note && state !== 'idle' && <span className="text-[11px] text-zinc-500">{note}</span>}
    </span>
  );
}
