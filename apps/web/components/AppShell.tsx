'use client';
import { Bot, History, LayoutDashboard, ListPlus, Map as MapIcon, PackageCheck, Settings, TriangleAlert, User, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type ServerConfig } from '@/lib/api';
import { isSupabaseEnabled } from '@/lib/config';
import { useStore } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { loadRemoteRoutes, loadRemoteSettings, subscribeRealtime } from '@/lib/sync';
import { Logo } from './Logo';

const NAV = [
  { href: '/', label: 'Kaart', icon: MapIcon },
  { href: '/deliveries', label: 'Leveringen', icon: PackageCheck },
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/routes/new', label: 'Lijst importeren', icon: ListPlus },
  { href: '/assistant', label: 'AI', icon: Bot },
  { href: '/history', label: 'Geschiedenis', icon: History },
  { href: '/settings', label: 'Instellingen', icon: Settings },
  { href: '/account', label: 'Account', icon: User },
];
const MOBILE_NAV = ['/', '/deliveries', '/dashboard', '/settings'];
/** Schermen die net als Google Maps/Waze de hele weergave gebruiken (geen menu's eromheen). */
const IMMERSIVE = ['/', '/navigate'];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(!isSupabaseEnabled());
  const [online, setOnline] = useState(true);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const pending = useStore((s) => s.pendingSync);
  const busy = useStore((s) => s.busy);
  const isLogin = pathname === '/login';

  // Authenticatie + eerste synchronisatie + realtime
  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    let unsub = () => {};
    const init = async () => {
      const { data } = await sb.auth.getSession();
      if (!data.session) {
        setReady(true);
        if (!isLogin) router.replace('/login');
        return;
      }
      useStore.getState().setUser(data.session.user.id);
      await useStore.getState().flush(); // eerst lokale wijzigingen versturen
      try {
        const [remote, settings] = await Promise.all([loadRemoteRoutes(), loadRemoteSettings()]);
        if (remote) useStore.getState().setRoutes(remote);
        if (settings && useStore.getState().pendingSync === 0) useStore.getState().setSettings(settings);
      } catch {
        /* offline: lokale kopie blijft bruikbaar */
      }
      unsub = subscribeRealtime(
        (stop) => {
          const st = useStore.getState();
          const route = st.routes.find((r) => r.id === stop.routeId);
          if (!route) return;
          const local = route.stops.find((s) => s.id === stop.id);
          if (local && (local.serverVersion ?? 0) >= stop.version) return;
          st.upsertRouteLocal({ ...route, stops: local ? route.stops.map((s) => (s.id === stop.id ? { ...s, ...stop } : s)) : [...route.stops, stop] });
        },
        async () => {
          const remote = await loadRemoteRoutes().catch(() => null);
          if (remote && useStore.getState().pendingSync === 0) useStore.getState().setRoutes(remote);
        },
      );
      setReady(true);
    };
    void init();
    const { data: sub } = sb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') router.replace('/login');
    });
    return () => {
      unsub();
      sub.subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void useStore.getState().flush();
    };
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    const t = setInterval(() => navigator.onLine && useStore.getState().pendingSync > 0 && useStore.getState().flush(), 30000);
    api.config().then(setConfig).catch(() => setConfig(null));
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      clearInterval(t);
    };
  }, []);

  if (isLogin) return <>{children}</>;
  if (!ready) return <div className="flex h-screen items-center justify-center text-white/50">Laden…</div>;

  const active = (href: string) => (href === '/' ? pathname === '/' || pathname === '/route' || (pathname.startsWith('/routes/') && pathname !== '/routes/new') : pathname.startsWith(href));

  if (IMMERSIVE.includes(pathname)) {
    return (
      <>
        {children}
        {(!online || pending > 0) && (
          <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+160px)] left-3 z-[1100] flex items-center gap-1.5 rounded-full bg-sky-950/90 px-3 py-1.5 text-xs text-sky-200 shadow-lg">
            <WifiOff size={13} /> {!online ? 'Offline — wijzigingen worden bewaard' : `${pending} wijziging(en) synchroniseren…`}
          </div>
        )}
      </>
    );
  }
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-white/5 bg-navy-950/80 p-5 lg:flex">
        <Logo />
        <nav className="mt-8 flex flex-col gap-1">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${active(href) ? 'bg-neon-500/10 text-neon-400' : 'text-white/60 hover:bg-white/5 hover:text-white'}`}>
              <Icon size={18} /> {label}
            </Link>
          ))}
        </nav>
        <p className="mt-auto text-xs text-white/30">Less Driving. More Deliveries.</p>
      </aside>
      <main className="min-w-0 flex-1 pb-24 lg:pb-8">
        {(config?.mockRouting || config?.mockGeocoder || config?.configError) && (
          <div className="flex items-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
            <TriangleAlert size={14} />
            {config?.configError
              ? `Configuratiefout: ${config.configError} — mockmodus actief.`
              : `Mockmodus: ${[config.mockGeocoder && 'geocodering', config.mockRouting && 'routering'].filter(Boolean).join(' en ')} gebruikt benaderde gegevens. Zie README → API-configuratie.`}
          </div>
        )}
        {(!online || pending > 0) && (
          <div className="flex items-center gap-2 border-b border-sky-500/20 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
            <WifiOff size={14} />
            {!online ? 'Offline — wijzigingen worden lokaal bewaard en later gesynchroniseerd. Nieuwe routeberekeningen vereisen internet.' : `${pending} wijziging(en) wachten op synchronisatie…`}
          </div>
        )}
        <div className="mx-auto max-w-6xl p-4 sm:p-6">{children}</div>
        {busy && (
          <div className="fixed inset-x-0 top-4 z-[1000] mx-auto w-fit rounded-full border border-neon-500/30 bg-navy-900 px-4 py-2 text-sm text-neon-400 shadow-lg">
            <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-neon-400" />
            {busy}
          </div>
        )}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-[900] grid grid-cols-4 border-t border-white/10 bg-navy-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {NAV.filter((n) => MOBILE_NAV.includes(n.href)).map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={`flex flex-col items-center gap-1 py-2.5 text-[11px] ${active(href) ? 'text-neon-400' : 'text-white/50'}`}>
            <Icon size={22} />
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
