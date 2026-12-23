# SwiftRoute AI

**Less Driving. More Deliveries.**

Professionele routeoptimalisatie voor pakketbezorgers, koeriers en zelfstandige bezorgers met 60–200 adressen per dag.
Eén gedeelde backend en database, een iPhone-app (Expo / React Native) en een responsieve webapp (Next.js).

---

## Inhoud

1. [Wat zit erin](#wat-zit-erin)
2. [Architectuur](#architectuur)
3. [Installatie](#installatie)
4. [Omgevingsvariabelen](#omgevingsvariabelen)
5. [Databaseconfiguratie (Supabase)](#databaseconfiguratie-supabase)
6. [API-configuratie (geocodering, routering, AI)](#api-configuratie)
7. [Ontwikkelomgeving](#ontwikkelomgeving)
8. [iOS-build](#ios-build)
9. [Webdeployment](#webdeployment)
10. [Productie-instructies](#productie-instructies)
11. [Testen](#testen)
12. [Bekende beperkingen](#bekende-beperkingen)

---

## Wat zit erin

| Fase | Functionaliteit | Status |
|---|---|---|
| A | **Hoofdscherm zoals Google Maps/Waze**: kaart over het hele scherm, zoekbalk met autocomplete om adressen snel achter elkaar toe te voegen (ook een hele lijst plakken), versleepbaar onderpaneel met Optimaliseer/Start | ✅ |
| A | Monorepo, huisstijl (marineblauw/zwart/felgroen), Supabase Auth (e-mail/wachtwoord, inloglink), lokale modus | ✅ |
| B | Adresinvoer: één adres, 100+ plakken, CSV, Excel (.xlsx), tekst over 2 regels, bewerken/verwijderen, dubbele adressen, validatie, postcode/plaats-herkenning, notities en tijdvensters in de tekst | ✅ |
| B | **Adres-autocomplete** zoals Google/Apple Maps: suggesties terwijl je typt (PDOK, dichtbij eerst), straat kiezen → huisnummer aanvullen; onvolledige adressen ("Damrak 1") worden in de buurt van je startlocatie gezocht | ✅ |
| B | **Rittenlijst scannen**: foto's (max. 6 pagina's) van je papieren rittenlijst → adressen uitgelezen (Claude vision) → controleren → automatisch geocoderen, optimaliseren en plannen | ✅ |
| B | Geocodering via PDOK (NL, gratis), Nominatim of Google, met cache (geheugen + database), deduplicatie, rate limiting en retries | ✅ |
| C | Route-engine: echte rijtijd/afstand-matrices (OSRM, Google Routes met live verkeer, GraphHopper), drie modi (snelste/kortste/slimste), tijdvensters, pauzes, servicetijd, eindpunt | ✅ |
| C | Optimizer: nearest neighbour + cheapest insertion + 2-opt (asymmetrisch, O(1)-delta) + Or-opt + Iterated Local Search; optioneel Google OR-Tools-service (VRP met tijdvensters) | ✅ |
| C | Resultaten: km, rijtijd, totale bezorgtijd, eindtijd, stops, tijdwinst, vergelijking origineel vs. geoptimaliseerd, waarschuwingen | ✅ |
| D | Interactieve kaart (Leaflet op web, Apple Maps op iOS), statuskleuren, genummerde stops, informatiekaart | ✅ |
| D | Geïntegreerde navigatie zoals Google Maps/Apple Kaarten: 3D-kaart die met je rijrichting meedraait, groene instructiebalk met afslagpijl + afstand + straatnaam (+ "Dan"-vooraankondiging), gesproken aankondigingen op ~500 m / 130 m / nu, positie vastgeklikt op de weg, gereden stuk grijs, ETA, afwijkingsdetectie + herroutering, aankomstdetectie met grote AFGELEVERD-knop. Proberen zonder te rijden: web `/navigate?demo=4` (gesimuleerde rit, 4× snelheid). Kaartstijl web: OpenFreeMap (`NEXT_PUBLIC_NAV_STYLE_DAY`/`_NIGHT` om te wijzigen) | ✅ |
| D | Externe navigatie: Google Maps / Apple Maps deep links, voorkeursapp instelbaar | ✅ |
| E | Leveringen: 7 statussen, grote AFGELEVERD-knop, foto, handtekening, ontvanger, opmerking, tijdstip; offline gemaakte foto's worden automatisch geüpload zodra er verbinding is | ✅ |
| E | Live herberekening met route-locking (afgerond blijft afgerond, huidige bestemming blijft eerst, vastgezette stops behouden hun volgorde) | ✅ |
| E | Realtime dashboard + dag/week/maand-statistieken | ✅ |
| F | Offline: lokale opslag, wachtrij met samenvoegen, synchronisatie bij herstel, conflictoplossing (afgeleverd wint, last-write-wins, notities samenvoegen) + DB-trigger die afgeronde leveringen beschermt | ✅ |
| — | Smart Delivery AI: beantwoordt vragen uitsluitend op basis van routegegevens; optioneel herformuleerd door Claude | ✅ |
| G | Automatische tests (TS, SQL/RLS, Python, end-to-end) + CI | ✅ |

## Architectuur

```
┌────────────────────┐     ┌────────────────────┐
│  apps/mobile (iOS) │     │   apps/web (Next)  │
│  Expo Router, RN   │     │  React, Tailwind   │
│  Apple Maps, GPS   │     │  Leaflet, PWA      │
└─────────┬──────────┘     └──────────┬─────────┘
          │  @swiftroute/client (gedeeld): API-client, zustand-store,
          │  offline-wachtrij, Supabase-sync, realtime
          ▼                           ▼
┌──────────────────────────────────────────────────────┐
│ Backend-API  (apps/web/app/api/* — Next.js routes)   │
│  /geocode  /optimize  /geometry  /assistant  /config │
│  • auth (Supabase JWT) • zod-validatie • rate limit  │
│  • API-sleutels uitsluitend server-side              │
└───────┬───────────────────┬──────────────────┬───────┘
        │                   │                  │
┌───────▼───────┐  ┌────────▼────────┐  ┌──────▼──────────────┐
│ Geocoders     │  │ Routeproviders  │  │ services/optimizer  │
│ PDOK/Nominatim│  │ OSRM / Google   │  │ Python + OR-Tools   │
│ /Google/mock  │  │ Routes/GraphHop.│  │ (optioneel)         │
└───────────────┘  └─────────────────┘  └─────────────────────┘
        ▲
┌───────┴──────────────────────────────────────────────┐
│ Supabase: PostgreSQL + PostGIS, Auth, Realtime,      │
│ Storage (afleverfoto's), Row Level Security          │
└──────────────────────────────────────────────────────┘
```

**Pakketten**

| Map | Inhoud |
|---|---|
| `packages/core` | Platformonafhankelijke domeinlogica: types, adresparser, CSV/Excel-mapping, duplicaten, geocoders, routeproviders, solver, planner (incl. route-locking), leveringsflow, statistieken, navigatiehulpen, offline-wachtrij, assistent, i18n (NL/EN). Geen UI, geen netwerk-singletons → volledig getest. |
| `packages/client` | Gedeelde client-laag voor web én iOS: API-client, zustand-store (`createAppStore`), Supabase-synchronisatie, DB-mapping. |
| `apps/web` | Next.js 16 webapp + backend-API-routes. |
| `apps/mobile` | Expo SDK 58 iPhone-app (Expo Router, react-native-maps, expo-location, expo-notifications, SecureStore). |
| `services/optimizer` | FastAPI + Google OR-Tools solver (Docker). |
| `supabase/` | Migraties (schema, PostGIS, RLS, RPC's, triggers) en database-beveiligingstests. |

**Belangrijke ontwerpkeuzes**

- **Optimalisatie draait server-side.** De telefoon stuurt de route naar `/api/optimize`; matrix + solver draaien op de server. De iPhone hoeft geen zware berekeningen te doen.
- **Geen rechte lijnen als rijafstand.** Alle afstanden/tijden komen uit een routeprovider (OSRM/Google/GraphHopper). Alleen de expliciete **mockmodus** benadert (hemelsbreed × omrijfactor) en de UI toont dan overal een waarschuwing.
- **Minder API-kosten:** geocode-cache (gedeeld via de database), identieke adressen één keer opvragen, matrix-cache per route; bij herberekening wordt de matrix uit de cache gesneden zodat afvinken geen nieuwe matrixkosten oplevert.
- **Route-locking:** bij herberekening blijven afgeronde stops afgerond, de huidige bestemming (`en_route`) blijft eerst en handmatig vastgezette stops volgen direct daarna in hun volgorde. Alleen de rest wordt opnieuw geoptimaliseerd — de volgende bestemming springt dus niet steeds om.
- **Meertaligheid:** labels via `packages/core/src/i18n.ts` (NL standaard, EN aanwezig).

## Installatie

Vereisten: Node.js ≥ 20 (22 aanbevolen), pnpm 10, (optioneel) Python 3.11+ voor OR-Tools, (voor iOS) een Mac met Xcode of een Expo/EAS-account.

```bash
git clone <repo> swiftroute && cd swiftroute
pnpm install
cp apps/web/.env.example apps/web/.env.local      # vul in, of laat leeg voor mockmodus
cp apps/mobile/.env.example apps/mobile/.env
pnpm dev:web                                        # http://localhost:3000
```

Zonder enige configuratie start alles in **lokale mockmodus**: geen login, gegevens in de browser, benaderde coördinaten en rijtijden (duidelijk gemarkeerd). Ideaal om de app te verkennen.

## Omgevingsvariabelen

### Web + backend (`apps/web/.env.local`)

| Variabele | Verplicht | Uitleg |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | productie | Supabase-project-URL. Leeg = lokale modus. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | productie | Publieke anon key (veilig in de browser dankzij RLS). |
| `SUPABASE_SERVICE_ROLE_KEY` | aanbevolen | **Alleen server.** Gedeelde geocode-cache in de database. Nooit `NEXT_PUBLIC_` ervoor zetten. |
| `GEOCODER_PROVIDER` | ja | `pdok` (NL, gratis, aanbevolen) · `nominatim` · `google` · `mock` |
| `ROUTING_PROVIDER` | ja | `osrm` · `google` (met live verkeer) · `graphhopper` · `mock` |
| `OSRM_URL`, `OSRM_MAX_TABLE_SIZE` | bij osrm | Eigen OSRM-server aanbevolen; demo-server is niet voor productie. |
| `GOOGLE_MAPS_API_KEY` | bij google | Routes API + Geocoding API inschakelen; key beperken tot je server-IP. |
| `GRAPHHOPPER_API_KEY`, `GRAPHHOPPER_URL` | bij graphhopper | Cloud of self-hosted. |
| `TOMTOM_API_KEY` | nee | **Live verkeer tijdens navigatie**: de rit naar de volgende stop houdt rekening met files, en elke 2 min wordt gecontroleerd of er een snellere route is. Gratis key (2.500 verzoeken/dag) via developer.tomtom.com. Zonder key: OSRM zonder verkeer. Ook voor filekleuren op de kaart (`/api/traffic`). |
| `SCAN_ACCESS_CODE` | nee | Code die de app eenmalig vraagt voordat foto-scans (betaald) mogen, als inloggen uit staat. |
| `NOMINATIM_URL`, `NOMINATIM_USER_AGENT` | bij nominatim | Eigen User-Agent met contactgegevens is verplicht. |
| `OPTIMIZER_SERVICE_URL`, `OPTIMIZER_SERVICE_TOKEN` | optioneel | OR-Tools-service; bij uitval valt de API automatisch terug op de ingebouwde solver. |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | voor foto-scan | Nodig voor **rittenlijst scannen** (Claude vision) en optioneel voor natuurlijker geformuleerde assistent-antwoorden (standaard `claude-opus-5-5`). Zonder key: scan-knop geeft een duidelijke melding, assistent werkt regelgebaseerd. |
| `ANTHROPIC_SCAN_MODEL` | optioneel | Ander model alleen voor de foto-scan. |
| `NEXT_PUBLIC_MAP_TILE_URL`, `NEXT_PUBLIC_MAP_ATTRIBUTION`, `NEXT_PUBLIC_MAP_DARK` | optioneel | Kaarttegels (standaard OpenStreetMap, donker weergegeven). Bij veel gebruik: eigen tegelprovider (MapTiler/Stadia) i.v.m. de OSM-gebruiksvoorwaarden. |
| `NEXT_PUBLIC_AUTH_MODE` | nee | `none` = geen login (persoonlijk gebruik): gegevens blijven op het toestel, de plan-API is open (begrensd per IP). Leeg = inloggen met Supabase en synchroniseren. iOS: `EXPO_PUBLIC_AUTH_MODE`. |
| `ALLOW_LOCAL_MODE` | nee | Alleen voor lokaal testen van een productiebuild zónder Supabase. In productie nooit zetten. |

### iOS-app (`apps/mobile/.env`)

| Variabele | Uitleg |
|---|---|
| `EXPO_PUBLIC_API_URL` | URL van de webdeployment (bevat de API). Lokaal: `http://<LAN-IP-van-je-pc>:3000`. |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Zelfde Supabase-project als web. |

Er staan **geen geheime sleutels** in de app: alle betaalde API's lopen via de backend.

## Databaseconfiguratie (Supabase)

1. Maak een project op [supabase.com](https://supabase.com) (regio EU, bv. Frankfurt).
2. Voer de migratie uit — via de CLI:
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push
   ```
   of plak `supabase/migrations/20261202000000_init.sql` in de SQL-editor.
3. Auth → Providers: e-mail aan. Auth → URL-configuratie: voeg je web-URL en `swiftroute://` toe als redirect.
4. Kopieer URL, anon key en service role key naar de omgevingsvariabelen.

**Schema:** `users`, `drivers`, `routes`, `stops` (met PostGIS `geography(point)` + GiST-index), `route_events`, `user_settings`, `geocode_cache`, storage-bucket `proofs`.
**Beveiliging:** Row Level Security op alle tabellen (`user_id = auth.uid()`), trigger die voorkomt dat een stop in andermans route wordt gezet, `geocode_cache` alleen voor de service role, privé-bucket per gebruikersmap.
**Functies:** `apply_stop_update` (optimistic concurrency voor offline sync), `delivery_stats` (dag/week/maand), `stops_within` (PostGIS-straalquery), trigger `protect_final_status` (afgeleverd wordt nooit stilzwijgend teruggezet).

## API-configuratie

### Geocodering

| Provider | Kosten | Voorwaarden / advies |
|---|---|---|
| **PDOK Locatieserver** (aanbevolen voor NL) | gratis, geen key | Officiële BAG-data; zoekt op postcode + huisnummer. |
| Nominatim | gratis | Max. 1 verzoek/s (afgedwongen), eigen User-Agent verplicht; voor volume een eigen instantie. |
| Google Geocoding | per verzoek | Cache max. 30 dagen (standaard TTL in de code). |

Resultaten met lage zekerheid worden als **“controleren”** gemarkeerd en vóór optimalisatie getoond, samen met niet-gevonden adressen.

### Routering

| Provider | Live verkeer | Opmerking |
|---|---|---|
| **OSRM** | nee | Gratis, snel, eenrichtingsverkeer/afslagverboden uit OpenStreetMap. Draai een eigen server (`osrm-backend` met Nederland-extract, `--max-table-size 250`). |
| **Google Routes API** | **ja** (`TRAFFIC_AWARE`) | Matrix in blokken van 25×25. Kosten ≈ n² elementen per optimalisatie (100 stops ≈ 10.000 elementen) — herberekeningen hergebruiken de cache. |
| GraphHopper | nee (cloud: deels) | Voertuigprofielen (`small_truck`, `bike`, …). |

Wegafsluitingen worden meegenomen voor zover de provider ze levert (Google: ja; OSRM/GraphHopper: alleen als je eigen kaartdata ze bevat).

### Rittenlijst scannen (foto → route)

Op het scherm **Adressen** (web: tab *Foto scannen*, iPhone: knop *📷 Scan rittenlijst*) maak je één of meer foto's van je papieren rittenlijst.
De server (`/api/scan`) stuurt de foto's naar Claude, met de instructie om alleen af te lezen wat er staat; het antwoord komt als gestructureerde JSON
(straat, huisnummer, postcode, plaats, notities, tijdvensters). Twijfelachtig gelezen adressen worden gemarkeerd, onleesbare regels apart getoond.
Je controleert/verbetert de lijst (tik op een adres om het aan te passen) en met **Plan mijn route** wordt alles gegeocodeerd, geoptimaliseerd en ingepland.

Privacy: de foto's (incl. eventuele klantnamen op de lijst) worden voor het uitlezen naar de Anthropic API gestuurd; ze worden niet in SwiftRoute opgeslagen.
Kosten: één API-aanroep per scan (alle pagina's samen).

### Smart Delivery AI

De feiten (resterende stops, tijden, clusters, besparing, tips) worden altijd deterministisch uit de routegegevens berekend (`packages/core/src/assistant`). Met `ANTHROPIC_API_KEY` herformuleert Claude het antwoord, met de instructie uitsluitend de meegegeven feiten te gebruiken; bij een fout of weigering valt de server terug op het regelgebaseerde antwoord. De AI verzint nooit reistijden of verkeer.

## Ontwikkelomgeving

```bash
pnpm dev:web                 # web + API op :3000
pnpm dev:mobile              # Expo dev server (iOS-app)
pnpm test                    # alle TypeScript-tests
pnpm typecheck               # alle pakketten

# OR-Tools-service
cd services/optimizer
python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn main:app --port 8090      # en zet OPTIMIZER_SERVICE_URL=http://localhost:8090
```

Lokale Supabase (optioneel): `npx supabase start` en gebruik de getoonde URL/keys.

Integratietest tegen de echte PDOK en OSRM (vereist internet): `REAL_NETWORK=1 pnpm --filter @swiftroute/core test`.
Achter een bedrijfsproxy: Node's `fetch` gebruikt `HTTPS_PROXY` alleen met `NODE_USE_ENV_PROXY=1`.

## iOS-build

De app gebruikt native modules (kaarten, locatie, camera, SecureStore), dus test op een echte iPhone met een **Expo Development Build** (Expo Go is niet voldoende voor alle modules).

```bash
cd apps/mobile
npm i -g eas-cli && eas login
eas init                                  # koppelt een EAS-project (zet EAS_PROJECT_ID)
eas device:create                         # registreer je iPhone (ad-hoc)
pnpm build:ios:dev                        # eas build --profile development --platform ios
pnpm start                                # open de dev build op je iPhone en scan de QR
```

Op een Mac kan ook lokaal: `npx expo run:ios --device`.
Productie: `pnpm build:ios:prod` en `eas submit -p ios` (Apple Developer-account vereist). Pas `IOS_BUNDLE_ID` aan in `app.config.ts`/omgeving.

Rechten (Nederlandse teksten) staan in `app.config.ts`: locatie (tijdens gebruik), camera, foto's. Externe navigatie gebruikt `comgooglemaps://` (Google Maps, indien geïnstalleerd, anders web) en `maps://` (Apple Maps).

## Webdeployment

**Vercel (aanbevolen)**
1. Importeer de repo, root directory `apps/web`, framework Next.js, install command `pnpm install` (monorepo wordt herkend).
2. Zet alle omgevingsvariabelen uit de tabel hierboven.
3. Deploy. De API-routes draaien als serverless functions (`maxDuration` 60–120 s voor grote routes).

**Docker / eigen server:** `pnpm --filter @swiftroute/web build && pnpm --filter @swiftroute/web start`.

**OR-Tools-service:** `docker build -t swiftroute-optimizer services/optimizer` en deploy (Cloud Run, Fly.io, …) met `OPTIMIZER_SERVICE_TOKEN`.

## Productie-instructies

- [ ] Supabase-migratie uitgevoerd; e-mailbevestiging aan; redirect-URL's ingesteld.
- [ ] `GEOCODER_PROVIDER=pdok` (NL) en een **eigen OSRM** of Google Routes voor routering; nooit `mock`.
- [ ] Google-key beperkt tot de Routes/Geocoding API en je server; budgetwaarschuwing ingesteld.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` alleen in server-omgeving; `ALLOW_LOCAL_MODE` niet gezet.
- [ ] Kaarttegels van een provider met passende licentie voor je volume (CARTO/MapTiler/Stadia).
- [ ] Rate limits in `apps/web/lib/server/auth.ts` afgestemd op je plan (in-memory per instantie; gebruik Redis/Upstash bij meerdere instanties).
- [ ] OR-Tools-service met token; monitoring op `/health`.
- [ ] iOS: privacyteksten gecontroleerd, App Privacy-formulier ingevuld (locatie, foto's).
- [ ] CI groen (`.github/workflows/ci.yml`).

## Testen

| Gebied | Waar | Commando |
|---|---|---|
| Adresimport, CSV/Excel, dubbele adressen, validatie | `packages/core/test/address.test.ts` | `pnpm --filter @swiftroute/core test` |
| Geocodering (PDOK/Nominatim/Google-parsing, cache, retries), routeproviders (OSRM-blokken, Google-matrix) | `packages/core/test/providers.test.ts` | idem |
| Routeberekening, optimum op kleine asymmetrische problemen, **60 en 100 adressen**, tijdvensters, pauzes, modi, route-locking, externe solver | `packages/core/test/optimizer.test.ts` | idem |
| Leveringen afvinken, dashboard, **offline synchronisatie + conflicten**, navigatie, assistent | `packages/core/test/delivery.test.ts` | idem |
| App-store (web+iOS): import → optimaliseren → afvinken → herberekenen, offline wachtrij → herstel | `packages/client/test/store.test.ts` | `pnpm --filter @swiftroute/client test` |
| **Databasebeveiliging**: RLS-isolatie tussen gebruikers, vervalste `user_id`, RPC-concurrency, PostGIS, triggers | `supabase/tests/10_rls_test.sql` | `DATABASE_URL=… ./supabase/tests/run.sh` (PostgreSQL + PostGIS) |
| Authenticatie API (401 zonder sessie, 503 zonder config in productie), invoervalidatie | `apps/web/lib/server/auth.ts`, `apps/web/test` | `pnpm --filter @swiftroute/web test` |
| End-to-end web (login lokale modus, 60+ adressen plakken, duplicaten, optimaliseren, navigeren, afvinken, dashboard, assistent, mobiel viewport) | `apps/web/e2e/smoke.mjs` | `ALLOW_LOCAL_MODE=true pnpm --filter @swiftroute/web start` + `BASE_URL=http://localhost:3000 node apps/web/e2e/smoke.mjs` |
| OR-Tools-solver (incl. tijdvensters, pauzes, route-locking) + HTTP | `services/optimizer/tests` | `pytest -q` |
| Rittenlijst-scan: omzetting, onzeker-markering, duplicaten over pagina's | `packages/core/test/scan.test.ts` + e2e stap `10-rittenlijst-scan` | idem |
| Echte PDOK + OSRM (optioneel) | `packages/core/test/real-network.test.ts` | `REAL_NETWORK=1 pnpm --filter @swiftroute/core test` |

**Handmatig op echte apparaten:** iPhone via de development build (GPS-navigatie buiten, offline afvinken in vliegtuigmodus en daarna synchronisatie, camera/handtekening, Apple/Google Maps-links); web in Safari/Chrome op desktop en mobiel.

## Bekende beperkingen

Eerlijk over wat (nog) niet kan:

- **Internet vereist** voor geocoderen, foto-scan, (her)optimaliseren, rit-instructies en live verkeer. Offline kun je de opgeslagen route volgen, statussen wijzigen en afleverbewijs vastleggen; alles (ook foto's) wordt gesynchroniseerd zodra er weer verbinding is.
- **Foto-scan** hangt af van de leesbaarheid van de foto; controleer gemarkeerde adressen altijd. Zonder `ANTHROPIC_API_KEY` is de scan uitgeschakeld.
- **Live verkeer** alleen met Google Routes. OSRM/GraphHopper gebruiken het wegennet zonder actuele drukte; de app toont dat als waarschuwing.
- **Voertuigbeperkingen** (hoogte/gewicht) worden alleen doorgegeven aan providers die profielen ondersteunen (GraphHopper `small_truck`/`truck`; Google: tol/snelweg vermijden).
- **Achtergrondlocatie** (navigatie met vergrendeld scherm) is niet ingeschakeld; het scherm blijft tijdens navigatie wel aan. Voor turn-by-turn met scherm uit kun je de externe navigatieknop gebruiken.
- **Gesproken instructies** gebruiken de spraakfunctie van het toestel/browser (Nederlandse stem moet beschikbaar zijn).
- **Meerdere chauffeurs**: het datamodel (`drivers`, `driver_id`) is voorbereid; de solver plant nu één voertuig per route.
- **Rate limiting** is in-memory per serverinstantie.

---

© SwiftRoute AI
