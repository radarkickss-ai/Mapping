// End-to-end rooktest van de webapp (mockmodus). Gebruik: BASE_URL=http://localhost:3000 node e2e/smoke.mjs [screenshotDir]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const shots = process.argv[2];
const STREETS = ['Kerkstraat', 'Prinsengracht', 'Herengracht', 'Damrak', 'Overtoom', 'Ceintuurbaan', 'Rozengracht', 'Vijzelstraat', 'Utrechtsestraat', 'Weteringschans'];
const PCS = ['1017 GB', '1015 CJ', '1016 DK', '1012 LG', '1054 HA', '1073 GK', '1016 NR', '1017 CW', '1017 VJ', '1017 ZL'];
const addresses = Array.from({ length: 60 }, (_, i) => `${STREETS[i % 10]} ${i + 1}, ${PCS[i % 10]} Amsterdam`).join('\n') + '\nKerkstraat 1, 1017GB Amsterdam\nOnbekendeweg, Nergens';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, geolocation: { latitude: 52.3676, longitude: 4.9041 }, permissions: ['geolocation'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const step = async (name, fn) => { await fn(); console.log('✓', name); if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

await step('01-login', async () => {
  await page.goto(`${BASE}/login`);
  await page.getByText('Doorgaan in lokale modus').click();
  await page.waitForURL(`${BASE}/`);
});
await step('02-adressen', async () => {
  await page.goto(`${BASE}/routes/new`);
  await page.locator('textarea').fill(addresses);
  await page.getByRole('button', { name: /adressen toevoegen/ }).click();
  await page.getByText('62 adressen').waitFor();
  await page.getByText('1 dubbel').waitFor();
  await page.getByText('Huisnummer ontbreekt.').first().waitFor();
  await page.getByRole('button', { name: 'Dubbele verwijderen' }).click();
  await page.getByText('61 adressen').waitFor();
  await page.getByPlaceholder('Adres van depot').fill('Damrak 1, 1012 LG Amsterdam');
});
await step('03-geimporteerd', async () => {
  await page.getByRole('button', { name: /Controleer & geocodeer/ }).click();
  await page.waitForURL(/\/routes\/.+imported=61/);
  await page.getByText(/niet gevonden/).first().waitFor();
});
await step('04-geoptimaliseerd', async () => {
  // onvindbaar adres verwijderen via het correctieblok
  await page.locator('form:has(button:has-text("Opnieuw zoeken")) button.btn-danger').first().click();
  await page.getByRole('button', { name: /Optimaliseer route/ }).click();
  await page.getByText('Geoptimaliseerd', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByText(/MOCKMODUS/).first().waitFor();
  const saved = await page.locator('text=Tijdwinst').locator('..').innerText();
  if (!/\d/.test(saved)) throw new Error('Geen tijdwinst getoond: ' + saved);
});
await step('05-navigatie', async () => {
  await page.goto(`${BASE}/navigate`);
  await page.getByText(/Stop 1 van 60/).waitFor();
  await page.getByRole('button', { name: 'AFGELEVERD' }).click();
  await page.getByText(/Stop 2 van 60/).waitFor();
});
await step('06-leveringen', async () => {
  await page.goto(`${BASE}/deliveries`);
  await page.getByText(/1 afgeleverd/).waitFor();
  await page.getByRole('button', { name: 'Niet thuis' }).click();
  await page.getByText(/1 mislukt/).waitFor();
});
await step('07-dashboard', async () => {
  await page.goto(`${BASE}/`);
  await page.getByText('Totaal pakketten').waitFor();
});
await step('08-assistent', async () => {
  await page.goto(`${BASE}/assistant`);
  await page.getByRole('button', { name: 'Hoeveel leveringen heb ik nog?' }).click();
  await page.getByText(/Je hebt nog 58 van de 60 leveringen/).waitFor();
});
await step('09-mobiel', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/navigate`);
  await page.getByRole('button', { name: 'AFGELEVERD' }).waitFor();
});
await browser.close();
if (errors.length) { console.error('Paginafouten:', errors); process.exit(1); }
console.log('Rooktest geslaagd');
