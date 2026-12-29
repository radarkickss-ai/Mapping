'use client';
import { modeLabel, parseAddressLine, type NavigationApp, type OptimizationMode, type VehicleType } from '@swiftroute/core';
import { useEffect, useState } from 'react';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { ErrorNote, PageHeader } from '@/components/ui';
import { api, type ServerConfig } from '@/lib/api';
import { useStore } from '@/lib/store';
import { setMapTheme, setScanOrder, useMapTheme, useScanOrder, type MapTheme, type ScanOrder } from '@/lib/theme';

const VEHICLES: [VehicleType, string][] = [['van', 'Bestelbus'], ['car', 'Auto'], ['truck', 'Vrachtwagen'], ['bike', 'Fiets'], ['ebike', 'E-bike'], ['scooter', 'Scooter']];

export default function SettingsPage() {
  const settings = useStore((s) => s.settings);
  const update = useStore((s) => s.updateSettings);
  const activeRoute = useStore((s) => s.routes.find((r) => r.id === s.activeRouteId));
  const setRouteEnds = useStore((s) => s.setRouteEnds);
  // Nieuwe begin/eindstop ook toepassen op de rit die nog niet begonnen is.
  const applyToActive = (ends: Parameters<typeof setRouteEnds>[1]) => {
    if (activeRoute && activeRoute.status === 'draft' && !activeRoute.stops.some((x) => x.status !== 'pending')) setRouteEnds(activeRoute.id, ends);
  };
  const endMode: 'none' | 'start' | 'custom' = settings.endAtStart ? 'start' : settings.defaultEnd ? 'custom' : 'none';
  const [customEnd, setCustomEnd] = useState(endMode === 'custom');
  const { theme } = useMapTheme();
  const scanOrder = useScanOrder();
  const [cfg, setCfg] = useState<ServerConfig | null>(null);
  const [startText, setStartText] = useState(settings.defaultStart?.label ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.config().then(setCfg).catch(() => null), []);

  const saveStart = async (text = startText) => {
    setError(null);
    if (!text.trim()) return update({ defaultStart: undefined });
    try {
      const { results } = await api.geocode([parseAddressLine(text)]);
      if (results[0].status === 'failed') throw new Error('Adres niet gevonden.');
      const place = { label: results[0].formattedAddress || text, lat: results[0].lat, lng: results[0].lng };
      update({ defaultStart: place });
      applyToActive({ start: place, ...(settings.endAtStart ? { end: place } : {}) });
      setMsg('Beginstop opgeslagen.');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const brk = settings.breaks[0];
  return (
    <>
      <PageHeader title="Instellingen" />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-4 p-5">
          <h2 className="font-bold">Navigatie</h2>
          <div>
            <label className="label">Standaard navigatie-app</label>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/5 p-1 text-sm">
              {([['internal', 'SwiftRoute'], ['google', 'Google Maps'], ['apple', 'Apple Maps']] as [NavigationApp, string][]).map(([k, l]) => (
                <button key={k} onClick={() => update({ preferredNavigation: k })} className={`rounded-lg py-2 ${settings.preferredNavigation === k ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}>{l}</button>
              ))}
            </div>
          </div>
          <div>
            <label className="label">Kaartweergave</label>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/5 p-1 text-sm">
              {([['auto', 'Automatisch'], ['light', 'Licht'], ['dark', 'Donker']] as [MapTheme, string][]).map(([k, l]) => (
                <button key={k} onClick={() => setMapTheme(k)} className={`rounded-lg py-2 ${theme === k ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}>{l}</button>
              ))}
            </div>
            <p className="mt-1 text-xs text-white/40">Automatisch: licht overdag, donker vanaf een kwartier na zonsondergang.</p>
          </div>
          <label className="flex items-center justify-between"><span>Gesproken instructies</span><input type="checkbox" className="h-5 w-5 accent-[#1ff28a]" checked={settings.voiceGuidance} onChange={(e) => update({ voiceGuidance: e.target.checked })} /></label>
          <label className="flex items-center justify-between"><span>Automatisch naar volgende stop</span><input type="checkbox" className="h-5 w-5 accent-[#1ff28a]" checked={settings.autoAdvance} onChange={(e) => update({ autoAdvance: e.target.checked })} /></label>
        </section>
        <section className="card relative z-20 space-y-4 p-5">
          <h2 className="font-bold">Routeplanning</h2>
          <div>
            <label className="label">Gescande rittenlijst</label>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/5 p-1 text-sm">
              {([['list', 'Scanvolgorde'], ['optimize', 'Optimaliseren']] as [ScanOrder, string][]).map(([k, l]) => (
                <button key={k} onClick={() => setScanOrder(k)} className={`rounded-lg py-2 ${scanOrder === k ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}>{l}</button>
              ))}
            </div>
            <p className="mt-1 text-xs text-white/40">Scanvolgorde: je rijdt de stops zoals ze op je papieren lijst staan. Op het hoofdscherm kun je per rit wisselen.</p>
          </div>
          <div>
            <label className="label">Standaard optimalisatie</label>
            <select className="input" value={settings.defaultOptimizationMode} onChange={(e) => update({ defaultOptimizationMode: e.target.value as OptimizationMode })}>
              {(['fastest', 'shortest', 'smart'] as const).map((m) => <option key={m} value={m}>{modeLabel(m)}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Beginstop</label>
            <AddressAutocomplete
              key={settings.defaultStart?.label ?? 'none'}
              defaultValue={settings.defaultStart?.label ?? ''}
              clearOnSelect={false}
              placeholder="Adres van depot"
              submitLabel="Opslaan"
              onSelect={async (a, label) => {
                setError(null);
                if (a.resolved) {
                  const place = { label: a.resolved.formattedAddress, lat: a.resolved.lat, lng: a.resolved.lng };
                  update({ defaultStart: place });
                  applyToActive({ start: place, ...(settings.endAtStart ? { end: place } : {}) });
                  setMsg('Beginstop opgeslagen.');
                } else {
                  setStartText(label);
                  await saveStart(label);
                }
              }}
            />
          </div>
          <p className="-mt-2 text-xs text-white/40">Leeg laten = je rit begint op je huidige locatie.{settings.defaultStart && <button className="ml-2 underline" onClick={() => { update({ defaultStart: undefined }); setMsg('Beginstop gewist: je huidige locatie wordt gebruikt.'); }}>Wissen</button>}</p>
          <div>
            <label className="label">Eindstop</label>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/5 p-1 text-sm">
              {([['none', 'Geen'], ['start', 'Terug naar begin'], ['custom', 'Ander adres']] as const).map(([k, l]) => (
                <button
                  key={k}
                  onClick={() => {
                    setCustomEnd(k === 'custom');
                    if (k === 'none') { update({ endAtStart: false, defaultEnd: undefined }); applyToActive({ end: null }); setMsg('Geen eindstop.'); }
                    if (k === 'start') { update({ endAtStart: true }); applyToActive({ end: activeRoute?.start ?? settings.defaultStart ?? null }); setMsg('Je rit eindigt weer bij je beginstop.'); }
                    if (k === 'custom') update({ endAtStart: false });
                  }}
                  className={`rounded-lg py-2 ${(customEnd ? 'custom' : endMode) === k ? 'bg-neon-500 font-semibold text-ink-900' : 'text-white/60'}`}
                >
                  {l}
                </button>
              ))}
            </div>
            {customEnd && (
              <div className="mt-2">
                <AddressAutocomplete
                  key={settings.defaultEnd?.label ?? 'none-end'}
                  defaultValue={settings.defaultEnd?.label ?? ''}
                  clearOnSelect={false}
                  placeholder="Adres eindstop (bv. depot of thuis)"
                  submitLabel="Opslaan"
                  onSelect={async (a, label) => {
                    setError(null);
                    try {
                      let place = a.resolved ? { label: a.resolved.formattedAddress, lat: a.resolved.lat, lng: a.resolved.lng } : undefined;
                      if (!place) {
                        const { results } = await api.geocode([parseAddressLine(label)]);
                        if (results[0].status === 'failed') throw new Error('Adres niet gevonden.');
                        place = { label: results[0].formattedAddress || label, lat: results[0].lat, lng: results[0].lng };
                      }
                      update({ defaultEnd: place, endAtStart: false });
                      applyToActive({ end: place });
                      setMsg('Eindstop opgeslagen.');
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                />
              </div>
            )}
            <p className="mt-1 text-xs text-white/40">Na je laatste stop navigeert de app hierheen, en de planning rekent de terugrit mee.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Tijd per stop (sec)</label>
              <input className="input" type="number" min={0} max={1800} value={settings.defaultServiceTimeSec} onChange={(e) => update({ defaultServiceTimeSec: Math.max(0, Math.min(1800, Number(e.target.value) || 0)) })} />
            </div>
            <div>
              <label className="label">Voertuig</label>
              <select className="input" value={settings.vehicle.type} onChange={(e) => update({ vehicle: { ...settings.vehicle, type: e.target.value as VehicleType } })}>
                {VEHICLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Pauze na (min)</label>
              <input className="input" type="number" min={0} max={720} value={brk?.afterMinutes ?? 0} onChange={(e) => update({ breaks: [{ afterMinutes: Number(e.target.value) || 0, durationMinutes: brk?.durationMinutes ?? 30 }] })} />
            </div>
            <div>
              <label className="label">Pauzeduur (min)</label>
              <input className="input" type="number" min={0} max={120} value={brk?.durationMinutes ?? 0} onChange={(e) => update({ breaks: Number(e.target.value) ? [{ afterMinutes: brk?.afterMinutes ?? 270, durationMinutes: Number(e.target.value) }] : [] })} />
            </div>
          </div>
          <label className="flex items-center justify-between"><span>Tol vermijden</span><input type="checkbox" className="h-5 w-5 accent-[#1ff28a]" checked={!!settings.vehicle.avoidTolls} onChange={(e) => update({ vehicle: { ...settings.vehicle, avoidTolls: e.target.checked } })} /></label>
          {msg && <p className="text-sm text-neon-400">{msg}</p>}
          <ErrorNote error={error} />
        </section>
        <section className="card space-y-2 p-5 lg:col-span-2">
          <h2 className="font-bold">Diensten (server)</h2>
          {cfg ? (
            <ul className="grid gap-2 text-sm sm:grid-cols-3">
              <li>Geocoder: <b>{cfg.geocoder}</b> {cfg.mockGeocoder && <span className="text-amber-300">(mock)</span>}</li>
              <li>Routering: <b>{cfg.routing}</b> {cfg.mockRouting && <span className="text-amber-300">(mock)</span>} {cfg.trafficAware ? '· live verkeer' : '· zonder live verkeer'}</li>
              <li>Optimalisatie: <b>{cfg.orTools ? 'OR-Tools + SwiftRoute ILS' : 'SwiftRoute ILS'}</b></li>
              <li>AI-assistent: <b>{cfg.assistantLlm ? 'regels + Claude' : 'regels'}</b></li>
            </ul>
          ) : <p className="text-sm text-white/50">Server niet bereikbaar.</p>}
        </section>
      </div>
    </>
  );
}
