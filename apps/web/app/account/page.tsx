'use client';
import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ErrorNote, PageHeader } from '@/components/ui';
import { isSupabaseEnabled } from '@/lib/config';
import { offlineQueue, useStore } from '@/lib/store';
import { supabase } from '@/lib/supabase';

export default function AccountPage() {
  const router = useRouter();
  const routes = useStore((s) => s.routes);
  const pending = useStore((s) => s.pendingSync);
  const [email, setEmail] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    sb.auth.getUser().then(({ data }) => {
      setEmail(data.user?.email ?? null);
      setName((data.user?.user_metadata?.name as string) ?? '');
    });
  }, []);

  const save = async () => {
    setError(null);
    setMsg(null);
    const sb = supabase();
    if (!sb) return;
    const { error } = await sb.auth.updateUser({ data: { name }, ...(password ? { password } : {}) });
    if (error) return setError(error.message);
    const { data } = await sb.auth.getUser();
    if (data.user) await sb.from('users').update({ name }).eq('id', data.user.id);
    setPassword('');
    setMsg('Account bijgewerkt.');
  };

  const logout = async () => {
    if (pending > 0 && !confirm(`${pending} wijziging(en) zijn nog niet gesynchroniseerd en gaan verloren. Toch uitloggen?`)) return;
    await supabase()?.auth.signOut();
    localStorage.removeItem('swiftroute.web.state');
    useStore.getState().setRoutes([]);
    await offlineQueue.flush(async () => ({ ok: true }));
    router.replace('/login');
  };

  const exportData = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), routes }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `swiftroute-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };

  return (
    <>
      <PageHeader title="Account" />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-4 p-5">
          {isSupabaseEnabled() ? (
            <>
              <div><div className="label">E-mailadres</div><div>{email ?? '…'}</div></div>
              <div><label className="label">Naam</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div><label className="label">Nieuw wachtwoord</label><input className="input" type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leeg laten om niet te wijzigen" /></div>
              <ErrorNote error={error} />
              {msg && <p className="text-sm text-neon-400">{msg}</p>}
              <div className="flex gap-2">
                <button className="btn-primary" onClick={save}>Opslaan</button>
                <button className="btn-secondary" onClick={logout}><LogOut size={18} /> Uitloggen</button>
              </div>
            </>
          ) : (
            <p className="text-sm text-white/60">Je gebruikt SwiftRoute zonder account: je routes worden alleen op dit toestel bewaard. Tip: zet de app op je beginscherm (Safari → Deel → Zet op beginscherm), dan blijven je gegevens bewaard. Inloggen en synchroniseren kan weer aan via NEXT_PUBLIC_AUTH_MODE (zie README).</p>
          )}
        </section>
        <section className="card space-y-3 p-5">
          <h2 className="font-bold">Gegevens</h2>
          <p className="text-sm text-white/60">{routes.length} routes · {pending} wachtende wijzigingen</p>
          <button className="btn-secondary" onClick={exportData}>Exporteer mijn gegevens (JSON)</button>
        </section>
      </div>
    </>
  );
}
