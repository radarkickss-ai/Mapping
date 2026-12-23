'use client';
import type { AddressSuggestion, GeocodeResult, LatLng, ParsedAddress } from '@swiftroute/core';
import { parseAddressLine } from '@swiftroute/core';
import { MapPin, Route as RouteIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { api } from '@/lib/api';

/** Gekozen suggestie → adres met exacte locatie (hoeft niet opnieuw opgezocht te worden). */
export function placeToAddress(r: GeocodeResult, label: string): ParsedAddress {
  return {
    raw: r.formattedAddress || label,
    street: r.street,
    houseNumber: r.houseNumber,
    houseNumberAddition: r.houseNumberAddition,
    postalCode: r.postalCode,
    city: r.city,
    country: 'NL',
    resolved: { lat: r.lat, lng: r.lng, formattedAddress: r.formattedAddress || label, provider: r.provider },
  };
}

interface Props {
  /** Gekozen of ingetypt adres. `resolved` is gezet als het uit een suggestie komt. */
  onSelect: (address: ParsedAddress, label: string) => void;
  near?: LatLng;
  placeholder?: string;
  className?: string;
  defaultValue?: string;
  autoFocus?: boolean;
  /** Tekst van de knop naast het veld (optioneel). */
  submitLabel?: React.ReactNode;
  clearOnSelect?: boolean;
  /** Plakken van meerdere regels: elke regel wordt een adres (snel een hele lijst toevoegen). */
  onPasteLines?: (lines: string[]) => void;
  /** Extra element links in het veld (bijv. menuknop), voor de zwevende zoekbalk. */
  leading?: React.ReactNode;
  /** Zwevende stijl zoals de zoekbalk van Google Maps. */
  floating?: boolean;
  /** Lichte stijl (wit), voor het lichte hoofdscherm. */
  light?: boolean;
}

/**
 * Adresveld met suggesties terwijl je typt (zoals Google/Apple Maps).
 * Je hoeft geen volledig adres in te vullen: "damrak 1" of "kerkstr 10 haarl" is genoeg.
 * Suggesties in de buurt van je startlocatie/positie komen eerst.
 */
export function AddressAutocomplete({ onSelect, near, placeholder = 'Zoek een adres…', className, defaultValue = '', autoFocus, submitLabel, clearOnSelect = true, onPasteLines, leading, floating, light }: Props) {
  const [text, setText] = useState(defaultValue);
  const [items, setItems] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cityHint, setCityHint] = useState('');
  const [here, setHere] = useState<LatLng | undefined>();
  const seq = useRef(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // Huidige positie als zoekgebied, alleen als de gebruiker al toestemming gaf (geen extra pop-up).
  useEffect(() => {
    if (near || !('permissions' in navigator)) return;
    navigator.permissions
      .query({ name: 'geolocation' as PermissionName })
      .then((p) => {
        if (p.state === 'granted') navigator.geolocation.getCurrentPosition((pos) => setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude }), () => {}, { maximumAge: 600000 });
      })
      .catch(() => {});
  }, [near]);

  useEffect(() => {
    const q = `${text} ${cityHint}`.trim();
    if (text.trim().length < 3) {
      setItems([]);
      return;
    }
    const id = ++seq.current;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api.suggest(q, near ?? here);
        if (id !== seq.current) return;
        setItems(r.suggestions);
        setActive(r.suggestions.length ? 0 : -1);
        setError(null);
      } catch (e) {
        if (id === seq.current) setError((e as Error).message);
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [text, cityHint, near, here]);

  const choose = async (s: AddressSuggestion) => {
    if (s.kind === 'street') {
      // Straat gekozen: huisnummer nog invullen; plaats onthouden voor de volgende suggesties.
      const [street, ...rest] = s.label.split(',');
      setText(`${street.trim()} `);
      setCityHint(rest.join(' ').trim());
      setOpen(true);
      inputRef.current?.focus();
      return;
    }
    // Veld meteen leegmaken (of de keuze tonen), zodat je direct het volgende adres kunt typen
    // terwijl de exacte locatie op de achtergrond wordt opgehaald.
    seq.current++;
    if (clearOnSelect) {
      setText('');
      setCityHint('');
    } else setText(s.label);
    setItems([]);
    setOpen(false);
    try {
      const { result } = await api.place(s.id);
      onSelect(placeToAddress(result, s.label), s.label);
    } catch {
      // Ophalen mislukt: toch toevoegen; het adres wordt dan gewoon opgezocht.
      onSelect(parseAddressLine(s.label), s.label);
    }
  };

  const submitFreeText = () => {
    if (!text.trim()) return;
    const full = `${text} ${cityHint}`.trim();
    onSelect(parseAddressLine(cityHint ? `${text.trim()}, ${cityHint}` : full), full);
    if (clearOnSelect) {
      setText('');
      setCityHint('');
    }
    setOpen(false);
  };

  return (
    <div className={`relative ${className ?? ''}`}>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (open && active >= 0 && items[active]) void choose(items[active]);
          else submitFreeText();
        }}
      >
        <div className={`relative flex flex-1 items-center ${floating ? (light ? 'rounded-2xl bg-white text-gray-900 shadow-[0_4px_20px_rgba(0,0,0,0.15)]' : 'rounded-2xl border border-white/10 bg-navy-900/95 shadow-2xl backdrop-blur') : ''}`}>
          {leading}
          <input
            ref={inputRef}
            enterKeyHint="done"
            className={floating ? `w-full bg-transparent px-3 py-3.5 text-[17px] outline-none ${light ? 'text-gray-900 placeholder:text-gray-400' : 'text-white placeholder:text-white/40'}` : 'input pr-24'}
            value={text}
            autoFocus={autoFocus}
            placeholder={placeholder}
            role="combobox"
            aria-expanded={open && items.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            autoComplete="off"
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) setCityHint('');
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              if (!onPasteLines || !/\r?\n/.test(pasted.trim())) return;
              e.preventDefault();
              onPasteLines(pasted.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
              setText('');
            }}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(items.length - 1, a + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === 'Escape') setOpen(false);
            }}
          />
          {cityHint && <span className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs ${light ? 'text-gray-400' : 'text-white/40'}`}>{cityHint}</span>}
        </div>
        {submitLabel && <button className="btn-primary px-3">{submitLabel}</button>}
      </form>
      {open && (items.length > 0 || loading || error) && text.trim().length >= 3 && (
        <ul id={listId} role="listbox" className={`absolute z-[1100] mt-1 max-h-[50vh] w-full overflow-y-auto rounded-2xl shadow-2xl ${light ? 'bg-white text-gray-900' : 'border border-white/10 bg-navy-900'}`}>
          {items.map((s, i) => (
            <li
              key={s.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                void choose(s);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-2.5 text-sm ${light ? (i === active ? 'bg-blue-50 text-blue-700' : 'text-gray-800') : i === active ? 'bg-neon-500/10 text-neon-400' : 'text-white/80'}`}
            >
              {s.kind === 'street' ? <RouteIcon size={15} className="shrink-0 opacity-60" /> : <MapPin size={15} className="shrink-0 opacity-60" />}
              <span className="truncate">{s.label}</span>
              {s.kind === 'street' && <span className={`ml-auto shrink-0 text-xs ${light ? 'text-gray-400' : 'text-white/40'}`}>+ huisnummer</span>}
            </li>
          ))}
          {loading && !items.length && <li className={`px-3 py-2.5 text-sm ${light ? 'text-gray-500' : 'text-white/40'}`}>Zoeken…</li>}
          {error && <li className="px-3 py-2.5 text-sm text-red-300">{error}</li>}
          {!loading && !error && !items.length && <li className={`px-3 py-2.5 text-sm ${light ? 'text-gray-500' : 'text-white/40'}`}>Geen suggesties — druk op Enter om toch toe te voegen.</li>}
        </ul>
      )}
    </div>
  );
}
