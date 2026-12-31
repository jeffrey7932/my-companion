'use client';

import { useCallback, useEffect, useState } from 'react';
import PageHeader from './PageHeader';

type Memory = { id: string; content: string; category: string };
const CATEGORIES = ['general', 'preference', 'relationship', 'routine', 'boundary', 'other'];

export default function MemoriesManager({ memoryEnabled }: { memoryEnabled: boolean }) {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [draft, setDraft] = useState<Memory>({ id: '', content: '', category: 'general' });
  const [status, setStatus] = useState('Loading…');

  const load = useCallback(async () => {
    const res = await fetch('/api/memories', { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) return setStatus('Could not load memories. Reload to try again.');
    setMemories((await res.json()).memories);
    setStatus('');
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function send(url: string, method: string, body?: object) {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    if (!res?.ok) return setStatus('That change was not saved. Try again.');
    setDraft({ id: '', content: '', category: 'general' });
    await load();
  }

  function save() {
    const { id, content, category } = draft;
    if (!content.trim()) return;
    void send(id ? `/api/memories/${id}` : '/api/memories', id ? 'PATCH' : 'POST', { content, category });
  }

  return (
    <main className="min-h-dvh">
      <PageHeader title="Memories" subtitle={memoryEnabled ? 'Memory is on' : 'Memory is off'} />
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        <div className="card space-y-3 p-4">
          <textarea className="input" maxLength={500} aria-label="Memory text" placeholder="Something to remember"
            value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
          <select className="input" aria-label="Category" value={draft.category}
            onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <button className="btn btn-primary w-full" onClick={save}>
            {draft.id ? 'Save changes' : 'Add memory'}
          </button>
        </div>
        {status && <p role="status" className="text-sm text-amber-300">{status}</p>}
        {!status && memories.length === 0 && <p className="text-sm text-zinc-400">No memories saved yet. Add one above.</p>}
        {memories.map((m) => (
          <div key={m.id} className="card p-4">
            <p className="break-words text-sm">{m.content}</p>
            <p className="mb-3 text-xs text-zinc-500">{m.category}</p>
            <div className="flex gap-2">
              <button className="btn btn-ghost" onClick={() => setDraft(m)}>Edit</button>
              <button className="btn btn-danger" onClick={() => confirm('Delete this memory?') && send(`/api/memories/${m.id}`, 'DELETE')}>Delete</button>
            </div>
          </div>
        ))}
        {memories.length > 0 && (
          <button className="btn btn-danger w-full" onClick={() => confirm('Delete all memories?') && send('/api/memories', 'DELETE')}>
            Delete all memories
          </button>
        )}
      </div>
    </main>
  );
}
