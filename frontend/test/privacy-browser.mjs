import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { assetType, buildOfflineAssets } from './offline-assets.mjs';

// Exercise the production browser bundle with offline fixtures. No browser
// profile, App Check token or Firebase project configuration is used.
const assets = await buildOfflineAssets();
const site = createServer((request, response) => {
  const path = request.url === '/' ? '/index.html' : request.url;
  if (!assets.has(path)) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': assetType(path) }).end(assets.get(path));
});
await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + site.address().port;
const marker = 'INVARIANTLAB_SYNTHETIC_LOCAL_ONLY_61BD';
let browser;
try {
  browser = await chromium.launch({ channel:'chrome', headless:true });
  for (const availability of ['absent', 'unavailable']) {
    const context = await browser.newContext({ serviceWorkers:'block' });
    const page = await context.newPage();
    let inferenceAttempts = 0, markerRequests = 0;
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.url().includes(marker) || (request.postData() ?? '').includes(marker)) markerRequests++;
      if (/generateContent/i.test(url.pathname)) inferenceAttempts++;
      if (url.origin !== origin) await route.abort();
      else await route.continue();
    });
    await page.addInitScript(state => {
      window.localAvailabilityChecks = 0;
      Object.defineProperty(window, 'LanguageModel', { configurable: true, value: state === 'absent' ? undefined : {
        availability: async () => { window.localAvailabilityChecks++; return 'unavailable'; }
      } });
    }, availability);
    try {
      await page.goto(origin);
      await page.getByRole('combobox',{name:'Load a synthetic requirement'}).selectOption('ambiguous');
      assert.equal(await page.locator('option[value="ONLY_IN_CLOUD"]').isDisabled(),false);
      await page.getByLabel('Firebase inference policy').selectOption('PREFER_ON_DEVICE');
      assert.equal(await page.getByRole('button',{name:'Extract intent'}).isDisabled(),true);
      await page.getByRole('checkbox',{name:/I approve sending this public synthetic/}).check();
      assert.equal(await page.getByRole('button',{name:'Extract intent'}).isEnabled(),true);
      await page.getByLabel('English requirement').fill(marker);
      assert.equal(await page.getByLabel('Firebase inference policy').inputValue(),'ONLY_ON_DEVICE');
      await page.getByLabel('Input classification').selectOption('PUBLIC_SYNTHETIC');
      assert.equal(await page.locator('option[value="ONLY_IN_CLOUD"]').isDisabled(),true);
      assert.equal(await page.locator('option[value="PREFER_ON_DEVICE"]').isDisabled(),true);
      assert.equal(await page.getByRole('checkbox',{name:/I approve sending this public synthetic/}).count(),0);
      for (const classification of ['UNKNOWN','SENSITIVE']) {
        await page.getByLabel('Input classification').selectOption(classification);
        for (const action of ['Generate candidate','Extract intent']) {
          await page.getByRole('button', { name:action }).click();
          const alert = page.getByRole('alert');
          await alert.waitFor();
          assert.match(await alert.textContent(), availability === 'absent' ? /on-device model is unavailable/ : /could not return a verified candidate/);
          assert.equal(await page.getByLabel('Candidate JSON').inputValue(), '');
        }
      }
      await page.getByRole('button',{name:'Continue with manual review'}).click();
      await page.getByText(/May zero reservations commit/).waitFor();
      assert.equal(await page.getByLabel('Candidate JSON').inputValue(),'');
      await page.getByRole('button',{name:'Exactly one commit is required',exact:true}).click();
      await page.getByRole('button',{name:'Use manual template'}).click();
      assert.equal(JSON.parse(await page.getByLabel('Candidate JSON').inputValue()).status,'READY');
      assert.equal(inferenceAttempts, 0);
      assert.equal(markerRequests, 0);
      assert.equal(await page.evaluate(() => window.localAvailabilityChecks > 0), availability === 'unavailable');
      console.log(availability + ': zero observed inference requests or synthetic marker transmissions');
    } finally { await context.close(); }
  }
} finally {
  await browser?.close();
  await new Promise((resolve, reject) => site.close(error => error ? reject(error) : resolve()));
}
