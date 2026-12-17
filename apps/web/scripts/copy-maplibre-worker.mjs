// MapLibre laadt zijn kaart-worker als los bestand; Next.js-bundeling breekt dat pad.
// Daarom kopiëren we de worker bij elke build naar public/ en wijst NavMap er expliciet naar.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = createRequire(import.meta.url).resolve('maplibre-gl/dist/maplibre-gl-worker.mjs');
const dest = join(here, '..', 'public', 'maplibre-gl-worker.mjs');
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(src, dest);
console.log('maplibre worker →', dest);
