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
  // Zonder login (lokale modus / NEXT_PUBLIC_AUTH_MODE=none) stuurt /login direct door naar de kaart.
  await page.goto(`${BASE}/login`);
  await page.waitForURL(`${BASE}/`);
  await page.getByRole('combobox').first().waitFor();
});
await step('02-adressen', async () => {
  await page.goto(`${BASE}/routes/new`);
  await page.getByRole('button', { name: 'Plakken' }).click();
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
  // handmatige flow: eerst controleren, daarna zelf optimaliseren
  await page.getByLabel('Route direct optimaliseren en plannen').uncheck();
  await page.getByRole('button', { name: /Controleer & geocodeer/ }).click();
  await page.waitForURL(/\/routes\/.+imported=61/);
  await page.getByText(/niet gevonden/).first().waitFor();
});
await step('04-geoptimaliseerd', async () => {
  // onvindbaar adres verwijderen via het correctieblok
  await page.getByText(/Tik op het veld voor suggesties/).first().waitFor();
  await page.getByRole('button', { name: 'Verwijderen' }).first().click();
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
  await page.goto(`${BASE}/dashboard`);
  await page.getByText('Totaal pakketten').waitFor();
});
await step('08-assistent', async () => {
  await page.goto(`${BASE}/assistant`);
  await page.getByRole('button', { name: 'Hoeveel leveringen heb ik nog?' }).click();
  await page.getByText(/Je hebt nog 58 van de 60 leveringen/).waitFor();
});
await step('10-rittenlijst-scan', async () => {
  // De scan-API (Claude vision) wordt hier nagebootst met wat er op de testfoto staat; de rest van de keten is echt.
  const sent = [];
  await page.route('**/api/scan', async (route) => {
    sent.push(JSON.parse(route.request().postData()));
    // Antwoord zoals /api/scan het teruggeeft (na scannedToParsed op de server).
    const a = (street, houseNumber, postalCode, extra = {}) => ({ raw: `${street} ${houseNumber}, ${postalCode} Amsterdam`, street, houseNumber, postalCode, city: 'Amsterdam', country: 'NL', ...extra });
    const addresses = [
      a('Damrak', '1', '1012 LG'),
      a('Prinsengracht', '263', '1016 GV', { notes: 'achterom' }),
      a('Kerkstraat', '10', '1017 GB', { houseNumberAddition: 'A', timeWindowStart: '09:00', timeWindowEnd: '12:00' }),
      a('Overtoom', '23', '1054 HA', { notes: 'bij buren 25' }),
      a('Ferdinand Bolstraat', '24', '1072 LA'),
      a('Kalverstraat', '212', '1012 XE', { notes: 'laadperron', needsReview: true }),
    ];
    await route.fulfill({ json: { addresses, unreadable: [] } });
  });
  await page.goto(`${BASE}/routes/new`);
  await page.getByRole('button', { name: 'Foto scannen' }).click();
  await page.locator('input[type=file][accept="image/*"]').setInputFiles(new URL('./fixtures/rittenlijst.jpg', import.meta.url).pathname);
  await page.getByAltText('Pagina 1').waitFor();
  await page.getByRole('button', { name: /Lees adressen uit/ }).click();
  await page.getByText('6 adressen').waitFor();
  if (sent.length !== 1 || sent[0].images.length !== 1 || sent[0].images[0].data.length < 1000) throw new Error('Foto niet correct verstuurd');
  await page.getByText(/Onzeker uit de foto gelezen/).first().waitFor();
  await page.getByRole('button', { name: /Plan mijn route/ }).click();
  // na plannen terug naar de kaart, met de route klaar om te starten
  await page.waitForURL(`${BASE}/`);
  await page.getByText('6 stops').waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: /Start rit/ }).waitFor({ timeout: 30000 });
});
await step('11-adres-autocomplete', async () => {
  await page.goto(`${BASE}/routes/new`);
  await page.getByRole('button', { name: 'Adres zoeken' }).click();
  const input = page.getByRole('combobox').first();
  await input.fill('Kerkstraat 10, 1017 GB Amsterdam');
  await page.getByRole('option').first().waitFor();
  await page.getByRole('option').first().click();
  await page.getByText('1 adressen').waitFor();
  // onvolledig adres (zonder postcode/plaats) mag, met Enter
  await input.fill('Damrak 1');
  await input.press('Escape');
  await page.locator('form:has([role=combobox]) button').first().click();
  await page.getByText('2 adressen').waitFor();
  await page.getByText(/we zoeken in de buurt van je startlocatie/).waitFor();
});
await step('12-kaart-snel-invoeren', async () => {
  // Hoofdscherm zoals Google Maps: adressen snel achter elkaar in de zoekbalk, daarna optimaliseren en starten.
  await page.goto(`${BASE}/`);
  await page.getByRole('button', { name: /Nieuwe rit beginnen/ }).click().catch(() => {});
  page.once('dialog', (d) => d.accept());
  await page.evaluate(() => {});
  const search = page.getByRole('combobox').first();
  for (const a of ['Damrak 5, 1012 LG Amsterdam', 'Kerkstraat 12, 1017 GB Amsterdam', 'Overtoom 30, 1054 HA Amsterdam']) {
    await search.fill(a);
    await page.getByRole('option').first().waitFor();
    await search.press('Enter');
  }
  if (!(await search.evaluate((el) => el === document.activeElement))) throw new Error('zoekbalk verloor focus');
  await page.getByRole('button', { name: /Plan en start rit/ }).click();
  await page.waitForURL(/\/navigate/, { timeout: 30000 });
  await page.goto(`${BASE}/`);
  await page.getByRole('button', { name: /Start rit|Verder rijden/ }).waitFor({ timeout: 30000 });
  // Optimalisatie ongedaan maken: lijstvolgorde = volgorde van invoer.
  await page.getByRole('radio', { name: 'Lijstvolgorde' }).click();
  await page.getByRole('radio', { name: 'Lijstvolgorde', checked: true }).waitFor();
  await page.getByText(/volgorde van je rittenlijst/).waitFor();
  await page.waitForFunction(() => !document.body.innerText.includes('Lijstvolgorde aanhouden'), null, { timeout: 30000 });
  const order = await page.locator('ul li').allInnerTexts();
  const pos = ['Damrak', 'Kerkstraat', 'Overtoom'].map((w) => order.findIndex((t) => t.includes(w)));
  if (pos.some((i) => i < 0) || !(pos[0] < pos[1] && pos[1] < pos[2])) throw new Error(`lijstvolgorde klopt niet: ${JSON.stringify(order)}`);
  await page.getByRole('radio', { name: 'Slimste volgorde' }).click();
  await page.getByRole('radio', { name: 'Slimste volgorde', checked: true }).waitFor();
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('link', { name: /Dashboard/ }).waitFor();
});
await step('09-mobiel', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/navigate`);
  await page.getByRole('button', { name: 'AFGELEVERD' }).waitFor();
});
await browser.close();
if (errors.length) { console.error('Paginafouten:', errors); process.exit(1); }
console.log('Rooktest geslaagd');
