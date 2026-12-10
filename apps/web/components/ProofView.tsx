'use client';
import { resolveProofUrl } from '@swiftroute/client';
import { formatClock, type Stop } from '@swiftroute/core';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

/** Toont het afleverbewijs van een afgeronde stop (foto via tijdelijke ondertekende URL). */
export function ProofView({ stop }: { stop: Stop }) {
  const [photo, setPhoto] = useState<string | undefined>();
  useEffect(() => {
    let alive = true;
    resolveProofUrl(supabase(), stop.proof?.photoUri).then((u) => alive && setPhoto(u));
    return () => {
      alive = false;
    };
  }, [stop.proof?.photoUri]);
  const p = stop.proof;
  if (!p) return <p className="text-sm text-white/50">Geen afleverbewijs vastgelegd.</p>;
  return (
    <div className="space-y-2 text-sm">
      <div className="text-white/60">Vastgelegd om {formatClock(p.capturedAt)}{p.recipientName ? ` · ontvanger: ${p.recipientName}` : ''}</div>
      {p.note && <div>📝 {p.note}</div>}
      <div className="flex flex-wrap gap-3">
        {photo && <img src={photo} alt="Afleverfoto" className="max-h-48 rounded-lg" />}
        {p.photoUri && !photo && <span className="text-white/40">Foto wordt geladen of nog niet geüpload…</span>}
        {p.signatureDataUrl && <img src={p.signatureDataUrl} alt="Handtekening" className="max-h-24 rounded-lg bg-white p-1" />}
      </div>
    </div>
  );
}
