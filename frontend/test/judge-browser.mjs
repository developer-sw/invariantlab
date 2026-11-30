import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = fileURLToPath(new URL('../',import.meta.url));
const live = process.argv.includes('--live');
const server = live ? null : await preview({root,preview:{host:'127.0.0.1',port:0}});
const origin = live ? JSON.parse(await readFile(new URL('../../.local/hosted-report-origins.json',import.meta.url),'utf8')).hosting :
  'http://127.0.0.1:' + server.httpServer.address().port;
assert.ok(!live || /^https:\/\/[a-z0-9-]+\.web\.app$/.test(origin));
const browser = await chromium.launch({channel:'chrome',headless:true});
try {
  const page = await browser.newPage();
  const errors = [], denied = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || url.origin !== origin ||
        !(url.pathname === '/judge.html' || url.pathname.startsWith('/assets/'))) {
      denied.push(request.resourceType()); return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin + '/judge.html');
  const verdict = page.locator('.replay strong').last();
  await verdict.waitFor();
  assert.equal(await verdict.innerText(),'PASS');
  await page.getByRole('button',{name:'Seeded reporting fault'}).click();
  assert.equal(await verdict.innerText(),'FAIL');
  assert.equal(await page.getByRole('row',{name:/Correct winners/}).getByRole('cell').last().innerText(),'Fail');
  await page.getByRole('button',{name:'Guarded run'}).click();
  assert.equal(await verdict.innerText(),'PASS');
  await page.getByText('Inspect the Java DSL and oracle recheck').click();
  assert.match(await page.locator('pre').innerText(),/WINNER_MATCH EQ true/);
  assert.equal(await page.getByText('41.636 s',{exact:true}).count(),1);
  async function download(label) {
    const pending = page.waitForEvent('download');
    await page.getByRole('link',{name:label}).click();
    const file = await pending;
    return readFile(await file.path());
  }
  const raw = await download('Production export ↓');
  const receipt = JSON.parse(await download('Render recheck ↓'));
  const report = JSON.parse(raw);
  assert.equal(createHash('sha256').update(raw).digest('hex'),receipt.exportSha256);
  assert.equal(receipt.runId,report.report.id);
  assert.equal(receipt.retainedReportDeepEqual,true);
  assert.deepEqual([receipt.comparedStates,receipt.falseAccept,receipt.falseReject],[256,0,0]);
  for (const width of [360,768,1280]) {
    await page.setViewportSize({width,height:800});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(denied,[]);
  console.log('Judge review passed. PASS/FAIL/PASS, Java evidence, original SHA-256 and three screen widths. Only public static GETs.');
} finally {
  await browser.close();
  if (server) await server.close();
}
