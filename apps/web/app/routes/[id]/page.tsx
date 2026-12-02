'use client';
import { useParams, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { RouteDetail } from '@/components/RouteDetail';
import { useRoute, useStore } from '@/lib/store';

export default function RoutePage() {
  const { id } = useParams<{ id: string }>();
  const q = useSearchParams();
  const route = useRoute(id);
  const setActive = useStore((s) => s.setActive);
  useEffect(() => {
    if (route) setActive(route.id);
  }, [route, setActive]);
  const imported = q.get('imported');
  return (
    <>
      {imported && (
        <div className="mb-4 rounded-xl border border-neon-500/30 bg-neon-500/10 px-4 py-3 text-sm text-neon-400">
          {imported} adressen geïmporteerd{Number(q.get('failed')) > 0 ? `, ${q.get('failed')} niet gevonden — corrigeer ze hieronder` : ''}.
          {q.get('mock') && ' (mockmodus: coördinaten benaderd)'}
        </div>
      )}
      <RouteDetail route={route} />
    </>
  );
}
