'use client';
import {
  dedupeAddresses, findDuplicates, formatAddress, modeLabel, parseAddressLine, parseCsvAddresses, rowsToAddresses, splitAddressText, validateAddress,
  type OptimizationMode, type ParsedAddress,
} from '@swiftroute/core';
import { Camera, ClipboardPaste, FileSpreadsheet, Locate, MapPin, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { ErrorNote, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { useStore } from '@/lib/store';

type Tab = 'scan' | 'paste' | 'file' | 'single';

/** Verklein een foto tot max. 2000 px (leesbaar voor tekst, klein genoeg voor upload). */
async function toJpegBase64(file: File, max = 2000): Promise<{ mediaType: 'image/jpeg'; data: string; preview: string }> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return { mediaType: 'image/jpeg', data: url.split(',')[1], preview: url };
}

const EXAMPLE = `Damrak 1, 1012 LG Amsterdam
Coolsingel 40, 3011 AD Rotterdam
Domplein 29, 3512 JE Utrecht`;

export default function NewRoutePage() {
  const router = useRouter();
  const settings = useStore((s) => s.settings);
  const newRoute = useStore((s) => s.newRoute);
  const importAddresses = useStore((s) => s.importAddresses);
  const optimize = useStore((s) => s.optimize);
  const [tab, setTab] = useState<Tab>('paste');
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'scan' || t === 'file' || t === 'single' || t === 'paste') setTab(t);
  }, []);
  const [photos, setPhotos] = useState<{ mediaType: 'image/jpeg'; data: string; preview: string }[]>([]);
  const [scanning, setScanning] = useState(false);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [autoPlan, setAutoPlan] = useState(true);
  const photoRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [list, setList] = useState<ParsedAddress[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState(`Route ${new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' })}`);
  const [mode, setMode] = useState<OptimizationMode>(settings.defaultOptimizationMode);
  const [startText, setStartText] = useState(settings.defaultStart?.label ?? '');
  const [start, setStart] = useState(settings.defaultStart);
  const [startTime, setStartTime] = useState(() => {
    const d = new Date();
    d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
    return d.toTimeString().slice(0, 5);
  });
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const duplicates = useMemo(() => findDuplicates(list), [list]);
  const dupIdx = useMemo(() => new Set(duplicates.flatMap((g) => g.indices.slice(1))), [duplicates]);
  const issues = useMemo(() => list.map((a) => validateAddress(a)), [list]);
  const errorCount = issues.filter((i) => i.some((x) => x.severity === 'error')).length;

  const add = (items: ParsedAddress[]) => {
    if (list.length + items.length > 250) {
      setError('Maximaal 250 adressen per route.');
      items = items.slice(0, 250 - list.length);
    }
    setList((l) => [...l, ...items]);
  };

  const onPaste = () => {
    const lines = splitAddressText(text);
    add(lines.map((l) => parseAddressLine(l)));
    setText('');
  };

  const onFile = async (f: File) => {
    setError(null);
    try {
      if (/\.xlsx?$/i.test(f.name)) {
        const { default: readXlsxFile } = await import('read-excel-file/browser');
        const rows = await readXlsxFile(f);
        add(rowsToAddresses(rows as unknown as (string | number | null)[][]));
      } else {
        add(parseCsvAddresses(await f.text()));
      }
    } catch (e) {
      setError(`Bestand kon niet worden gelezen: ${(e as Error).message}`);
    }
  };

  const addPhotos = async (files: FileList) => {
    setError(null);
    try {
      const next = await Promise.all(Array.from(files).slice(0, 6 - photos.length).map((f) => toJpegBase64(f)));
      setPhotos((p) => [...p, ...next].slice(0, 6));
    } catch {
      setError('Foto kon niet worden gelezen. Probeer een JPEG- of PNG-foto.');
    }
  };

  const scan = async () => {
    setError(null);
    setScanning(true);
    try {
      const images = photos.map(({ mediaType, data }) => ({ mediaType, data }));
      const KEY = 'sr-scan-code';
      let r;
      try {
        r = await api.scan(images, localStorage.getItem(KEY) ?? undefined);
      } catch (e) {
        if ((e as { status?: number }).status !== 401) throw e;
        // Eenmalig de scan-code vragen en op dit apparaat onthouden.
        const code = window.prompt('Voer je scan-code in (eenmalig op dit apparaat):')?.trim();
        if (!code) throw new Error('Scannen geannuleerd: scan-code nodig.');
        r = await api.scan(images, code);
        localStorage.setItem(KEY, code);
      }
      if (!r.addresses.length) setError('Er zijn geen adressen gevonden op de foto. Maak een scherpere foto met de hele lijst in beeld.');
      add(r.addresses);
      setUnreadable(r.unreadable);
      setPhotos([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setScanning(false);
    }
  };

  const locateStart = () => {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setStart({ label: 'Huidige locatie', lat: p.coords.latitude, lng: p.coords.longitude });
        setStartText('Huidige locatie');
      },
      () => setError('Locatie niet beschikbaar. Geef toestemming of vul een startadres in.'),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const geocodeStart = async () => {
    if (!startText.trim() || startText === start?.label) return start;
    const a = parseAddressLine(startText);
    const { results } = await api.geocode([a], settings.defaultStart);
    if (results[0].status === 'failed') throw new Error('Startadres niet gevonden.');
    const s = { label: results[0].formattedAddress || startText, lat: results[0].lat, lng: results[0].lng };
    setStart(s);
    return s;
  };

  const submit = async () => {
    setError(null);
    if (!list.length) return setError('Voeg eerst adressen toe.');
    try {
      const startPlace = await geocodeStart();
      const [h, m] = startTime.split(':').map(Number);
      const st = new Date();
      st.setHours(h, m, 0, 0);
      const route = newRoute({ name, mode, start: startPlace, startTime: st.toISOString() });
      const { failed, mock } = await importAddresses(route.id, list, (d, t) => setProgress(`${d}/${t} adressen gegeocodeerd`));
      if (autoPlan) {
        setProgress('Route optimaliseren…');
        await optimize(route.id, mode);
      }
      setProgress(null);
      router.push(autoPlan ? '/' : `/routes/${route.id}?imported=${list.length}&failed=${failed}${mock ? '&mock=1' : ''}`);
    } catch (e) {
      setProgress(null);
      setError((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader title="Adressen invoeren" subtitle="Plak, importeer of typ je afleveradressen. Wij controleren ze vóór de route wordt berekend." />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <div className="card relative z-20 p-4">
            <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-white/5 p-1 text-sm sm:grid-cols-4">
              {([['paste', 'Lijst plakken', ClipboardPaste], ['scan', 'Foto scannen', Camera], ['file', 'Excel / CSV', FileSpreadsheet], ['single', 'Adres zoeken', MapPin]] as const).map(([k, l, Icon]) => (
                <button key={k} onClick={() => setTab(k)} className={`flex items-center justify-center gap-2 rounded-lg py-2 ${tab === k ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}>
                  <Icon size={16} /> {l}
                </button>
              ))}
            </div>
            {tab === 'scan' && (
              <div className="space-y-3">
                <p className="text-sm text-white/60">
                  Maak een foto van je papieren rittenlijst (meerdere pagina’s mogen, max. 6). SwiftRoute leest de adressen uit; jij controleert ze, daarna wordt de route automatisch gepland.
                </p>
                <div className="flex flex-wrap gap-2">
                  {photos.map((p, i) => (
                    <div key={i} className="relative">
                      <img src={p.preview} alt={`Pagina ${i + 1}`} className="h-28 w-20 rounded-lg object-cover" />
                      <button className="absolute -right-2 -top-2 rounded-full bg-ink-900 p-1 text-white/70" onClick={() => setPhotos((x) => x.filter((_, j) => j !== i))} aria-label="Verwijder foto"><X size={14} /></button>
                      <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px]">p. {i + 1}</span>
                    </div>
                  ))}
                  {photos.length < 6 && (
                    <button className="flex h-28 w-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-white/15 text-xs text-white/50" onClick={() => photoRef.current?.click()}>
                      <Camera size={20} /> {photos.length ? 'Pagina +' : 'Foto'}
                    </button>
                  )}
                  <input ref={photoRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) void addPhotos(e.target.files); e.target.value = ''; }} />
                </div>
                <button className="btn-primary" disabled={!photos.length || scanning} onClick={scan}>
                  <Camera size={18} /> {scanning ? 'Adressen uitlezen…' : `Lees adressen uit${photos.length ? ` (${photos.length} foto${photos.length > 1 ? '’s' : ''})` : ''}`}
                </button>
                <p className="text-xs text-white/40">Tip: leg de lijst plat, goed belicht en recht in beeld. Onzeker gelezen adressen worden gemarkeerd.</p>
                {unreadable.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                    Niet leesbaar ({unreadable.length}) — voeg deze handmatig toe:
                    <ul className="mt-1 list-disc pl-5">{unreadable.map((u, i) => <li key={i}>{u}</li>)}</ul>
                  </div>
                )}
              </div>
            )}
            {tab === 'paste' && (
              <div className="space-y-3">
                <textarea className="input min-h-48 font-mono text-sm" placeholder={`Eén adres per regel, bijvoorbeeld:\n${EXAMPLE}`} value={text} onChange={(e) => setText(e.target.value)} />
                <div className="flex flex-wrap gap-2">
                  <button className="btn-primary" disabled={!text.trim()} onClick={onPaste}><Plus size={18} /> {splitAddressText(text).length || ''} adressen toevoegen</button>
                  <button className="btn-secondary" onClick={() => setText(EXAMPLE)}>Voorbeeld</button>
                </div>
                <p className="text-xs text-white/40">Tip: notitie na “|”, tijdvenster als [09:00-12:00]. Postcode + huisnummer (“1012AB 10”) werkt ook.</p>
              </div>
            )}
            {tab === 'file' && (
              <div
                className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-white/10 p-8 text-center"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files[0];
                  if (f) void onFile(f);
                }}
              >
                <Upload className="text-neon-400" />
                <p className="text-sm text-white/60">Sleep een .xlsx- of .csv-bestand hierheen. Kolommen zoals <i>Adres, Straat, Huisnummer, Postcode, Plaats, Notitie, Van, Tot</i> worden automatisch herkend.</p>
                <button className="btn-secondary" onClick={() => fileRef.current?.click()}>Bestand kiezen</button>
                <input ref={fileRef} type="file" accept=".csv,.txt,.xlsx,.xls" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
              </div>
            )}
            {tab === 'single' && (
              <div className="space-y-2">
                <AddressAutocomplete
                  autoFocus
                  near={start ?? settings.defaultStart}
                  placeholder="Typ een adres, bijv. damrak 1 of kerkstraat 10 haarlem"
                  submitLabel={<Plus size={18} />}
                  onSelect={(a) => add([a])}
                />
                <p className="text-xs text-white/40">Je hoeft niet alles in te vullen: kies een suggestie of druk op Enter. Adressen in de buurt van je startlocatie komen eerst.</p>
              </div>
            )}
          </div>

          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 p-4">
              <div className="font-semibold">
                {list.length} adressen
                {errorCount > 0 && <span className="ml-2 chip bg-red-500/15 text-red-300">{errorCount} onvolledig</span>}
                {dupIdx.size > 0 && <span className="ml-2 chip bg-amber-500/15 text-amber-300">{dupIdx.size} dubbel</span>}
              </div>
              <div className="flex gap-2">
                {dupIdx.size > 0 && <button className="btn-secondary py-2 text-sm" onClick={() => setList(dedupeAddresses(list).unique)}>Dubbele verwijderen</button>}
                {list.length > 0 && <button className="btn-danger py-2 text-sm" onClick={() => setList([])}><Trash2 size={16} /> Alles wissen</button>}
              </div>
            </div>
            <ul className="max-h-[520px] divide-y divide-white/5 overflow-y-auto">
              {list.map((a, i) => (
                <li key={i} className={`flex items-start gap-3 px-4 py-3 ${dupIdx.has(i) ? 'bg-amber-500/5' : ''}`}>
                  <span className="mt-0.5 w-8 shrink-0 text-right text-sm text-white/30">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    {editing === i ? (
                      <form onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('v') as HTMLInputElement).value; setList((l) => l.map((x, j) => (j === i ? { ...parseAddressLine(v), notes: x.notes, timeWindowStart: x.timeWindowStart, timeWindowEnd: x.timeWindowEnd } : x))); setEditing(null); }}>
                        <input name="v" autoFocus className="input py-1.5 text-sm" defaultValue={formatAddress(a) || a.raw} onBlur={(e) => e.currentTarget.form?.requestSubmit()} />
                      </form>
                    ) : (
                      <div className="truncate text-sm">{formatAddress(a) || a.raw}</div>
                    )}
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {issues[i].map((x) => <span key={x.code} className={`chip ${x.severity === 'error' ? 'bg-red-500/15 text-red-300' : 'bg-amber-500/15 text-amber-300'}`}>{x.message}</span>)}
                      {dupIdx.has(i) && <span className="chip bg-amber-500/15 text-amber-300">Dubbel adres</span>}
                      {a.timeWindowStart && <span className="chip bg-sky-500/15 text-sky-300">{a.timeWindowStart}–{a.timeWindowEnd}</span>}
                      {a.notes && <span className="chip bg-white/10 text-white/60">📝 {a.notes}</span>}
                    </div>
                  </div>
                  <button className="text-white/40 hover:text-white" onClick={() => setEditing(i)} aria-label="Bewerken"><Pencil size={16} /></button>
                  <button className="text-white/40 hover:text-red-300" onClick={() => setList((l) => l.filter((_, j) => j !== i))} aria-label="Verwijderen"><Trash2 size={16} /></button>
                </li>
              ))}
              {list.length === 0 && <li className="p-8 text-center text-sm text-white/40">Nog geen adressen toegevoegd.</li>}
            </ul>
          </div>
        </div>

        <div className="space-y-4">
          <div className="card relative z-10 space-y-4 p-4">
            <div>
              <label className="label">Routenaam</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
            </div>
            <div>
              <label className="label">Startlocatie (depot)</label>
              <div className="flex gap-2">
                <AddressAutocomplete
                  key={start?.label ?? 'start'}
                  className="flex-1"
                  defaultValue={startText}
                  clearOnSelect={false}
                  placeholder="Adres van depot"
                  near={settings.defaultStart}
                  onSelect={(a, label) => {
                    setStartText(label);
                    setStart(a.resolved ? { label: a.resolved.formattedAddress, lat: a.resolved.lat, lng: a.resolved.lng } : undefined);
                  }}
                />
                <button className="btn-secondary px-3" onClick={locateStart} title="Gebruik huidige locatie"><Locate size={18} /></button>
              </div>
              <p className="mt-1 text-xs text-white/40">{start ? `✓ ${start.label}` : 'Leeg laten: de eerste stop wordt het vertrekpunt.'}</p>
            </div>
            <div>
              <label className="label">Vertrektijd</label>
              <input className="input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </div>
            <div>
              <label className="label">Optimalisatie</label>
              <div className="grid gap-1.5">
                {(['fastest', 'shortest', 'smart'] as const).map((m) => (
                  <button key={m} onClick={() => setMode(m)} className={`rounded-xl border px-3 py-2 text-left text-sm ${mode === m ? 'border-neon-500 bg-neon-500/10 text-neon-400' : 'border-white/10 text-white/70'}`}>
                    {modeLabel(m)}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-white/70">
              <input type="checkbox" className="h-4 w-4 accent-[#1ff28a]" checked={autoPlan} onChange={(e) => setAutoPlan(e.target.checked)} />
              Route direct optimaliseren en plannen
            </label>
            <ErrorNote error={error} />
            {progress && <div className="text-sm text-neon-400">{progress}</div>}
            <button className="btn-primary w-full text-lg" disabled={!list.length || !!progress} onClick={submit}>
              <MapPin size={20} /> {autoPlan ? 'Plan mijn route' : 'Controleer & geocodeer'} {list.length > 0 && `(${list.length})`}
            </button>
            {errorCount > 0 && <p className="text-xs text-amber-300">Onvolledige adressen worden toch geprobeerd; mislukte adressen kun je daarna corrigeren.</p>}
          </div>
        </div>
      </div>
    </>
  );
}
