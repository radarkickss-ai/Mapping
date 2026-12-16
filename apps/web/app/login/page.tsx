'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Logo } from '@/components/Logo';
import { ErrorNote } from '@/components/ui';
import { isSupabaseEnabled } from '@/lib/config';
import { useStore } from '@/lib/store';
import { supabase } from '@/lib/supabase';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register' | 'magic'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const enabled = isSupabaseEnabled();
  // Zonder login (persoonlijk gebruik) is er niets om in te loggen: direct naar de kaart.
  useEffect(() => {
    if (!enabled) router.replace('/');
  }, [enabled, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const sb = supabase();
    if (!sb) return;
    setLoading(true);
    try {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        router.replace('/');
        router.refresh();
      } else if (mode === 'register') {
        if (password.length < 8) throw new Error('Wachtwoord moet minimaal 8 tekens zijn.');
        const { error } = await sb.auth.signUp({ email, password, options: { data: { name } } });
        if (error) throw error;
        setInfo('Account aangemaakt. Controleer je e-mail om je adres te bevestigen.');
      } else {
        const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
        if (error) throw error;
        setInfo('Inloglink verstuurd. Open de e-mail op dit apparaat.');
      }
    } catch (err) {
      const msg = (err as Error).message;
      setError(/Invalid login/i.test(msg) ? 'Onjuist e-mailadres of wachtwoord.' : msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-md p-8">
        <Logo size="lg" />
        {!enabled ? (
          <div className="mt-8 space-y-4">
            <p className="text-sm text-white/70">
              Supabase is niet geconfigureerd. De app draait in <b>lokale modus</b>: gegevens blijven in deze browser en worden niet gesynchroniseerd.
              Zie de README om authenticatie en synchronisatie in te schakelen.
            </p>
            <button className="btn-primary w-full" onClick={() => { useStore.getState().setUser('local-user'); router.replace('/'); }}>
              Doorgaan in lokale modus
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-8 space-y-4">
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/5 p-1 text-sm">
              {(['login', 'register', 'magic'] as const).map((m) => (
                <button type="button" key={m} onClick={() => setMode(m)} className={`rounded-lg py-2 ${mode === m ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}>
                  {m === 'login' ? 'Inloggen' : m === 'register' ? 'Registreren' : 'Inloglink'}
                </button>
              ))}
            </div>
            {mode === 'register' && (
              <div>
                <label className="label">Naam</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </div>
            )}
            <div>
              <label className="label">E-mailadres</label>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </div>
            {mode !== 'magic' && (
              <div>
                <label className="label">Wachtwoord</label>
                <input className="input" type="password" required minLength={mode === 'register' ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
              </div>
            )}
            <ErrorNote error={error} />
            {info && <div className="rounded-xl border border-neon-500/30 bg-neon-500/10 px-3 py-2 text-sm text-neon-400">{info}</div>}
            <button className="btn-primary w-full" disabled={loading}>{loading ? 'Bezig…' : mode === 'login' ? 'Inloggen' : mode === 'register' ? 'Account aanmaken' : 'Stuur inloglink'}</button>
          </form>
        )}
      </div>
    </div>
  );
}
