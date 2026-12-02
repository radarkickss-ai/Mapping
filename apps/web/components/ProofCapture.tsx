'use client';
import { Camera, Eraser } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface ProofValue {
  photoUri?: string;
  signatureDataUrl?: string;
  note?: string;
  recipientName?: string;
}

async function compress(file: File, max = 1280): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((res) => canvas.toBlob((b) => res(b!), 'image/jpeg', 0.72));
}

const blobToDataUrl = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.readAsDataURL(b); });

/** Optioneel afleverbewijs: foto, handtekening, ontvanger en opmerking. */
export function ProofCapture({ stopId, onChange }: { stopId: string; onChange: (v: ProofValue) => void }) {
  const [value, setValue] = useState<ProofValue>({});
  const [uploading, setUploading] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const signed = useRef(false);

  useEffect(() => onChange(value), [value, onChange]);

  const onPhoto = async (f: File) => {
    setUploading(true);
    try {
      const blob = await compress(f);
      const sb = supabase();
      if (sb && navigator.onLine) {
        const { data: u } = await sb.auth.getUser();
        const path = `${u.user?.id}/${stopId}-${Date.now()}.jpg`;
        const { error } = await sb.storage.from('proofs').upload(path, blob, { contentType: 'image/jpeg' });
        if (!error) {
          setValue((v) => ({ ...v, photoUri: `storage://proofs/${path}` }));
          return;
        }
      }
      // Offline of lokale modus: lokaal bewaren (gecomprimeerd).
      const dataUrl = await blobToDataUrl(blob);
      setValue((v) => ({ ...v, photoUri: dataUrl }));
    } finally {
      setUploading(false);
    }
  };

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * e.currentTarget.width, ((e.clientY - r.top) / r.height) * e.currentTarget.height] as const;
  };

  return (
    <div className="space-y-3">
      <div>
        <label className="label">Foto als afleverbewijs</label>
        <label className="btn-secondary w-full cursor-pointer">
          <Camera size={18} /> {uploading ? 'Verwerken…' : value.photoUri ? 'Foto vervangen' : 'Foto maken'}
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && onPhoto(e.target.files[0])} />
        </label>
        {value.photoUri?.startsWith('data:') && <img src={value.photoUri} alt="Afleverfoto" className="mt-2 max-h-40 rounded-lg" />}
        {value.photoUri?.startsWith('storage://') && <p className="mt-1 text-xs text-neon-400">Foto geüpload ✓</p>}
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between">
          <label className="label mb-0">Handtekening</label>
          <button
            type="button"
            className="flex items-center gap-1 text-xs text-white/50"
            onClick={() => {
              canvas.current!.getContext('2d')!.clearRect(0, 0, 600, 200);
              signed.current = false;
              setValue((v) => ({ ...v, signatureDataUrl: undefined }));
            }}
          >
            <Eraser size={12} /> Wissen
          </button>
        </div>
        <canvas
          ref={canvas}
          width={600}
          height={200}
          className="h-32 w-full touch-none rounded-xl border border-white/10 bg-white"
          onPointerDown={(e) => {
            drawing.current = true;
            const ctx = e.currentTarget.getContext('2d')!;
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.strokeStyle = '#0b0d10';
            ctx.beginPath();
            ctx.moveTo(...pos(e));
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const ctx = e.currentTarget.getContext('2d')!;
            ctx.lineTo(...pos(e));
            ctx.stroke();
            signed.current = true;
          }}
          onPointerUp={(e) => {
            drawing.current = false;
            if (signed.current) {
              const url = e.currentTarget.toDataURL('image/png');
              setValue((v) => ({ ...v, signatureDataUrl: url }));
            }
          }}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="input" placeholder="Naam ontvanger" onChange={(e) => setValue((v) => ({ ...v, recipientName: e.target.value || undefined }))} />
        <input className="input" placeholder="Opmerking (bijv. bij buren nr. 12)" onChange={(e) => setValue((v) => ({ ...v, note: e.target.value || undefined }))} />
      </div>
    </div>
  );
}
