import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

// Run against the local stack. Chrome uses a fresh profile; this suite exercises manual candidates.
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const endpoint = 'http://127.0.0.1:5173';
const marker = 'Private synthetic marker for the local browser smoke test';
const unexpected = [];
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(error.message));
page.on('request', request => {
  const url = new URL(request.url());
  if (url.protocol === 'blob:' || url.protocol === 'data:') return;
  if (url.origin !== endpoint || request.postData()?.includes(marker)) unexpected.push(url.origin);
});
const results = { recordedAt: new Date().toISOString(), browser: browser.version(), runs: [] };
try {
  await page.goto(endpoint);
  await page.getByText('Local API connected', { exact: true }).waitFor();
  assert.equal(await page.getByRole('link',{name:'Participant study',exact:true}).getAttribute('href'),'/participant.html');
  await page.getByText('How to use the workbench',{exact:true}).click();
  assert.equal(await page.locator('#guide li').count(),4);
  await page.getByText('How to use the workbench',{exact:true}).click();
  assert.equal(await page.getByRole('navigation',{name:'Verification workflow'}).getByRole('link').count(),4);
  const expectedSources = new Map(Object.entries({
    'stage-06-sqlite-observations.json':'experiments/stage06-transaction/offline/results.json',
    'stage-07-oracle-comparison.txt':'experiments/stage07-comparison/results.txt',
    'firebase-cloud-text-rule.json':'benchmarks/firebase-cloud-text-rule-20261130.json',
    'archived-postgres-runs.json':'benchmarks/p0-browser.json',
    'firebase-sdk-54-trials.json':'benchmarks/intent-firebase-study-20261130.json',
    'firebase-sdk-comparison-summary.json':'benchmarks/intent-firebase-summary-20261130.json',
    'firebase-sdk-postgres-replay.json':'benchmarks/intent-booking-replay-20261130.json'
  }));
  const sourceLinks = await page.locator('#library a[download]').all();
  assert.equal(sourceLinks.length,expectedSources.size);
  for (const link of sourceLinks) {
    const filename = await link.getAttribute('download');
    assert.ok(expectedSources.has(filename));
    const response = await context.request.get(new URL(await link.getAttribute('href'),endpoint).href);
    assert.equal(response.ok(),true);
    assert.ok((await response.body()).equals(await readFile(new URL('../../' + expectedSources.get(filename),import.meta.url))));
    if (filename === 'firebase-sdk-comparison-summary.json') {
      const stats = await response.json();
      for (const [key,label] of [['EXTRACTION','Compact extraction and Java compilation'],['FULL','Full candidate generation']]) {
        const {commonOutcomeMatches,started} = stats.byMethod[key].overall;
        assert.equal(await page.getByRole('row').filter({hasText:label}).getByRole('cell').last().innerText(),commonOutcomeMatches + ' / ' + started);
      }
    }
    expectedSources.delete(filename);
  }
  assert.equal(expectedSources.size,0);
  await page.getByLabel('English requirement').fill(marker);
  assert.equal(await page.getByLabel('Input classification').inputValue(), 'UNKNOWN');
  assert.equal(await page.getByLabel('Firebase inference policy').inputValue(), 'ONLY_ON_DEVICE');
  assert.equal(await page.locator('option[value="ONLY_IN_CLOUD"]').isDisabled(), true);
  const independent = page.getByRole('combobox',{name:/^Reference policy/});
  assert.equal(await independent.inputValue(),'UNREVIEWED');
  await independent.selectOption('EXACTLY_ONE');

  async function runAndExport(name) {
    await page.getByRole('checkbox', { name: /I approve the/ }).check();
    await page.getByRole('button', { name: 'Run verification', exact: true }).click();
    const exportButton = page.getByRole('button', { name: /Export JSON/ });
    await exportButton.waitFor({ timeout: 35_000 });
    const pendingDownload = page.waitForEvent('download');
    await exportButton.click();
    const download = await pendingDownload;
    const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
    const { report, candidateOrigin } = exported;
    assert.equal('browserAppCheck' in exported,false);
    assert.equal(report.state, 'SUCCEEDED');
    assert.equal(report.verdict, 'PASS');
    assert.equal(report.approvedRequests, 20);
    if (report.scenario === 'BOOKING') {
      assert.equal(candidateOrigin.mode, 'MANUAL_TEMPLATE');
      assert.equal(report.observation.committed, 1);
      assert.deepEqual(report.observation.committedUsers, report.observation.successfulUsers);
      assert.equal(report.observation.reportingControl.verdict, 'FAIL');
      assert.equal(report.policy, name);
    } else {
      assert.equal(report.scenario, 'POINTS');
      assert.equal(report.observation.balance, 990);
      assert.equal(report.observation.rollbackBalance, 1000);
      assert.equal(report.observation.distinctReceipts, 1);
    }
    results.runs.push({ name, id: report.id, verdict: report.verdict, observation: report.observation });
  }

  await page.getByLabel('Candidate JSON').fill(JSON.stringify({
    status: 'READY', parallelRequests: 20, assertions: [{ field: 'COMMITTED', op: 'LE', value: '1' }]
  }));
  const validate = page.getByRole('button', { name: 'Validate against reference policy' });
  await validate.click();
  await page.getByRole('heading', { name: 'REJECTED ORACLE' }).waitFor();
  await page.getByText('Counterexample',{exact:true}).waitFor();
  await page.getByText('Validated DSL',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Run verification', exact: true }).isDisabled(), true);
  assert.match(await page.locator('.result').innerText(), /127 false accepts/);
  results.weakRuleFalseAccepts = 127;
  for (const policy of ['EXACTLY_ONE', 'AT_MOST_ONE']) {
    await page.getByRole('combobox', { name: /^Reference policy/ }).selectOption(policy);
    await page.getByRole('button', { name: 'Use manual template' }).click();
    await validate.click();
    await page.getByRole('heading', { name: 'MATCH IN BOUNDED DOMAIN' }).waitFor();
    await runAndExport(policy);
  }
  await page.getByRole('combobox', { name: /^Scenario/ }).selectOption('POINTS');
  await page.getByRole('heading',{name:'Points debit protocol'}).waitFor();
  assert.equal(await page.getByRole('navigation',{name:'Verification workflow'}).getByRole('link').count(),3);
  await runAndExport('POINTS');
  for (const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  }
  assert.deepEqual(unexpected, []);
  assert.deepEqual(pageErrors, []);
  // Offline UI simulation only. No real App Check exchange or model inference.
  const checkPage = await browser.newPage();
  await checkPage.route('**/src/firebase.ts*', route => route.fulfill({contentType:'text/javascript',body:`
    export function infer() { throw new Error('Unexpected inference'); }
    export async function verifyAppCheck() {
      if (window.simulatedFailure) throw new Error('private diagnostic marker');
      return {verified:true,elapsedMs:41,token:'private diagnostic marker'};
    }
  `}));
  await checkPage.goto(endpoint);
  await checkPage.getByText('Firebase App Check',{exact:true}).click();
  const verifyApp = checkPage.getByRole('button',{name:'Verify App Check',exact:true});
  await verifyApp.click();
  await checkPage.getByText('App Check verified · 41 ms',{exact:true}).waitFor();
  await checkPage.evaluate(() => { window.simulatedFailure = true; });
  await verifyApp.click();
  await checkPage.getByText(/^App Check verification failed · \d+ ms$/).waitFor();
  assert.doesNotMatch(await checkPage.locator('body').innerText(),/private diagnostic marker/);
  await checkPage.close();
  if (process.env.INVARIANTLAB_SMOKE_REPORT) {
    await writeFile(process.env.INVARIANTLAB_SMOKE_REPORT, JSON.stringify(results, null, 2) + '\n');
  }
  console.log('Chrome verified two booking policies, rejected a weak rule, and exported all three PostgreSQL reports.');
} finally {
  await browser.close();
}
