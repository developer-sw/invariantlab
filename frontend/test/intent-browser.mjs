import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { assetType, buildOfflineAssets } from './offline-assets.mjs';

// Only the Chrome model is a test double. The compiler, rule validation and
// PostgreSQL run use the local service. This test produces no model benchmark.
const endpoint = 'http://127.0.0.1:5173';
const marker = 'LOCAL_ONLY_COMPACT_REVIEW_TEST';
const assets = await buildOfflineAssets();
const browser = await chromium.launch({ channel:'chrome', headless:true });
try {
  const context = await browser.newContext({ serviceWorkers:'block' });
  let outgoingMarker = false;
  const submissions = [];
  await context.route('**/*', async route => {
    const request = route.request();
    const target = new URL(request.url());
    if (request.url().includes(marker) || request.postData()?.includes(marker)) outgoingMarker = true;
    if (target.origin !== endpoint) return route.abort();
    if (target.pathname === '/api/intents/compile') submissions.push(request.postDataJSON());
    if (target.pathname.startsWith('/api/')) return route.continue();
    const path = target.pathname === '/' ? '/index.html' : target.pathname;
    if (assets.has(path)) return route.fulfill({contentType:assetType(path),body:assets.get(path)});
    return route.fulfill({status:404,body:''});
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(window,'LanguageModel',{ configurable:true, value:{
      availability:async () => 'available',
      create:async () => ({ prompt:async () => window.fixtureReply, destroy() {} })
    }});
  });
  await page.goto(endpoint);
  await page.getByText('Local API connected',{exact:true}).waitFor();
  await page.getByLabel('English requirement').fill(marker);
  assert.equal(await page.getByLabel('Input classification').inputValue(),'UNKNOWN');
  const extract = async reply => {
    await page.evaluate(value => { window.fixtureReply = JSON.stringify(value); },reply);
    await page.getByRole('button',{name:'Extract intent',exact:true}).click();
  };
  const compilation = page.getByRole('button',{name:'Compile approved intent',exact:true});
  const compilerApproval = page.locator('section').filter({has:page.getByRole('heading',{name:'Review extracted intent'})}).getByRole('checkbox');
  const reference = page.getByRole('combobox',{name:/^Reference policy/});
  const run = page.getByRole('button',{name:'Run verification',exact:true});
  const booking = { scenario:'BOOKING', policy:'AT_MOST_ONE', requests:2 };
  const zeroQuestion = page.getByText(/May zero reservations commit/);
  await page.getByRole('button',{name:'Use manual template'}).click();
  await zeroQuestion.waitFor();
  assert.equal(await page.getByLabel('Candidate JSON').inputValue(),'');
  await extract({ ...booking, extra:marker });
  await page.getByRole('alert').filter({hasText:/did not return the three/}).waitFor();
  assert.equal(submissions.length,0);

  await reference.selectOption('EXACTLY_ONE');
  await extract({scenario:'BOOKING',policy:'UNKNOWN',requests:0});
  await zeroQuestion.waitFor();
  await page.getByRole('button',{name:'Use manual template'}).click();
  assert.equal(await reference.inputValue(),'EXACTLY_ONE');
  assert.equal(await page.getByLabel('Candidate JSON').inputValue(),'');
  assert.equal(await run.isDisabled(),true);
  await extract(booking);
  await compilerApproval.check();
  assert.equal(await compilation.isDisabled(),true);
  await page.getByRole('button',{name:'Use manual template'}).click();
  await page.getByRole('button',{name:'Exactly one commit is required',exact:true}).click();
  assert.equal(await page.getByLabel('Candidate JSON').inputValue(),'');
  await page.getByRole('button',{name:'Use manual template'}).click();
  assert.equal(JSON.parse(await page.getByLabel('Candidate JSON').inputValue()).status,'READY');
  assert.equal(submissions.length,0);
  await reference.selectOption('UNREVIEWED');

  await extract({scenario:'BOOKING',policy:'UNKNOWN',requests:0});
  await page.getByRole('heading',{name:'Review extracted intent'}).waitFor();
  await zeroQuestion.waitFor();
  assert.equal(await compilation.isDisabled(),true);
  assert.equal(await reference.inputValue(),'UNREVIEWED');
  await reference.selectOption('NEEDS_CLARIFICATION');
  await compilerApproval.check();
  await compilation.click();
  await page.getByRole('heading',{name:'NEEDS CLARIFICATION'}).waitFor();
  assert.equal(await run.isDisabled(),true);
  await page.getByRole('button',{name:'Zero commits are allowed',exact:true}).click();
  assert.equal(await reference.inputValue(),'AT_MOST_ONE');
  assert.equal(await run.isDisabled(),true);

  for (const hold of ['NEEDS_CLARIFICATION','UNSUPPORTED']) {
    await reference.selectOption(hold);
    await page.getByRole('button',{name:'Use manual template'}).click();
    assert.equal(await reference.inputValue(),hold);
    assert.equal(await page.getByLabel('Candidate JSON').inputValue(),'');
    if (hold === 'NEEDS_CLARIFICATION') await zeroQuestion.waitFor();
    else await page.getByText(/Does this requirement describe concurrent requests/).waitFor();
    assert.equal(await page.getByRole('button',{name:'Validate against reference policy'}).isDisabled(),true);
    await page.evaluate(() => { window.fixtureReply = '{"status":"READY","parallelRequests":20,"assertions":[{"field":"COMMITTED","op":"EQ","value":"1"}]}'; });
    await page.getByRole('button',{name:'Generate candidate',exact:true}).click();
    await page.getByText('Full generation',{exact:true}).waitFor();
    assert.equal(await reference.inputValue(),hold);
    assert.equal(await run.isDisabled(),true);
    await extract(booking);
    await page.getByRole('heading',{name:'Review extracted intent'}).waitFor();
    assert.equal(await reference.inputValue(),hold);
    assert.equal(await run.isDisabled(),true);
  }
  assert.equal(await page.getByLabel('Parallel requests').inputValue(),'20');
  await reference.selectOption('EXACTLY_ONE');
  await compilerApproval.check();
  await compilation.click();
  await page.getByRole('heading',{name:'CONFLICT'}).waitFor();
  assert.equal(await run.isDisabled(),true);
  await reference.selectOption('NEEDS_CLARIFICATION');
  await compilerApproval.check();
  await compilation.click();
  await page.getByRole('heading',{name:'CONFLICT'}).waitFor();
  await zeroQuestion.waitFor();
  await page.getByRole('button',{name:'Use manual template'}).click();
  assert.equal(await page.getByLabel('Candidate JSON').inputValue(),'');
  await page.getByText('Previous Java verdict for this requirement · CONFLICT',{exact:true}).waitFor();
  await extract(booking);
  await page.getByLabel('Parallel requests').fill('2');
  await reference.selectOption('AT_MOST_ONE');
  assert.equal(await compilerApproval.isChecked(),false);
  await compilerApproval.check();
  await compilation.click();
  await page.getByRole('heading',{name:'MATCH IN BOUNDED DOMAIN'}).waitFor();
  assert.equal(await run.isDisabled(),true);
  await page.getByRole('checkbox',{name:/I approve the validated candidate/}).check();
  await run.click();
  await page.getByRole('button',{name:/Export JSON/}).waitFor({timeout:35000});
  assert.equal(await page.locator('#observations .metrics').first().getByText('PASS',{exact:true}).count(),1);
  assert.equal(submissions.length,4);
  assert.deepEqual(submissions.at(-1),{ extraction:JSON.stringify(booking), reference:'AT_MOST_ONE', approvedRequests:2, approved:true });
  assert.equal(outgoingMarker,false);
  await page.getByLabel('English requirement').fill(marker + ' revised');
  assert.equal(await reference.inputValue(),'UNREVIEWED');
  assert.equal(await run.isDisabled(),true);
  console.log('Simulated model replies: extras blocked, fresh zero-commit clarification required after UNKNOWN, both holds survive all methods, Java conflicts preserved, independent confirmations and real local PostgreSQL PASS. Zero marker egress.');
} finally { await browser.close(); }
