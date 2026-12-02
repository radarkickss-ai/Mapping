'use client';
import { Bot, Send } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { useRoute, useStore } from '@/lib/store';

const SUGGESTIONS = [
  'Wat is mijn snelste route?',
  'Welke adressen liggen dicht bij elkaar?',
  'Hoeveel tijd heb ik nog nodig?',
  'Welke stops kan ik het beste combineren?',
  'Hoeveel leveringen heb ik nog?',
  'Hoe kan ik mijn route efficiënter maken?',
];

type Msg = { role: 'user' | 'ai'; text: string; actions?: { type: 'reoptimize' | 'set_mode'; mode?: 'fastest' | 'shortest' | 'smart'; label: string }[]; source?: string };

export default function AssistantPage() {
  const route = useRoute();
  const optimize = useStore((s) => s.optimize);
  const reoptimize = useStore((s) => s.reoptimize);
  const [msgs, setMsgs] = useState<Msg[]>([{ role: 'ai', text: 'Hoi! Ik beantwoord vragen over je route, uitsluitend op basis van je echte routegegevens.' }]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);

  const ask = async (question: string) => {
    if (!question.trim()) return;
    setMsgs((m) => [...m, { role: 'user', text: question }]);
    setQ('');
    setLoading(true);
    try {
      const r = await api.assistant(question, route);
      setMsgs((m) => [...m, { role: 'ai', text: r.answer, actions: r.actions, source: r.source }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'ai', text: `Kon de vraag niet verwerken: ${(e as Error).message}` }]);
    } finally {
      setLoading(false);
    }
  };

  const act = async (a: NonNullable<Msg['actions']>[number]) => {
    if (!route) return;
    try {
      if (a.type === 'set_mode') await optimize(route.id, a.mode);
      else await reoptimize(route.id);
      setMsgs((m) => [...m, { role: 'ai', text: 'Klaar — de route is herberekend.' }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'ai', text: (e as Error).message }]);
    }
  };

  return (
    <>
      <PageHeader title="Smart Delivery AI" subtitle={route ? `Over: ${route.name}` : 'Geen actieve route'} />
      <div className="card flex h-[calc(100dvh-15rem)] flex-col">
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {msgs.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] whitespace-pre-line rounded-2xl px-4 py-3 text-sm ${m.role === 'user' ? 'bg-neon-500 text-ink-900' : 'bg-white/5'}`}>
                {m.role === 'ai' && <Bot size={14} className="mb-1 text-neon-400" />}
                {m.text}
                {m.actions?.map((a) => <button key={a.label} className="btn-secondary mt-2 w-full py-2 text-xs" onClick={() => act(a)}>{a.label}</button>)}
              </div>
            </div>
          ))}
          {loading && <div className="text-sm text-white/40">Bezig met nadenken…</div>}
        </div>
        <div className="flex flex-wrap gap-2 border-t border-white/5 p-3">
          {SUGGESTIONS.map((s) => <button key={s} className="chip bg-white/5 py-1.5 text-white/70 hover:bg-white/10" onClick={() => ask(s)}>{s}</button>)}
        </div>
        <form className="flex gap-2 border-t border-white/5 p-3" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Stel een vraag over je route…" maxLength={500} />
          <button className="btn-primary px-4" disabled={loading}><Send size={18} /></button>
        </form>
      </div>
    </>
  );
}
