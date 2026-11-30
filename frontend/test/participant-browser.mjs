import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { assetType } from './offline-assets.mjs';

// QA only. The real Firebase SDK uses an in-memory Chrome LanguageModel test double.
// The participant page, validation API, run API and PostgreSQL use their ordinary implementations.
const root=fileURLToPath(new URL('../',import.meta.url));
const base='/study-smoke/';
const origin='http://127.0.0.1:5173';
const result=await build({root,base,configFile:false,envFile:false,logLevel:'error',resolve:{dedupe:['firebase']},
  define:Object.fromEntries(['FIREBASE_API_KEY','FIREBASE_PROJECT_ID','FIREBASE_APP_ID','RECAPTCHA_SITE_KEY']
    .map(key=>['import.meta.env.VITE_'+key,JSON.stringify('offline-fixture')])),
  build:{write:false,rollupOptions:{input:fileURLToPath(new URL('../participant.html',import.meta.url))}}});
const assets=new Map(result.output.map(a=>[base+a.fileName,a.type==='chunk'?a.code:a.source]));
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
let postedRuns=0, databaseReports=0;
const apiPosts=[],consoleErrors=[];
await context.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if (url.origin!==origin) return route.abort();
  if (url.pathname.startsWith('/api/')) {
    if (req.method()==='POST') {
      const payload=req.postDataJSON();
      apiPosts.push({path:url.pathname,payload});
      if (url.pathname==='/api/runs') postedRuns++;
    }
    if (url.pathname.endsWith('/report')) databaseReports++;
    return route.continue();
  }
  if (assets.has(url.pathname)) return route.fulfill({contentType:assetType(url.pathname),body:assets.get(url.pathname)});
  return route.fulfill({status:404,body:''});
});
await context.addInitScript(()=>{
  Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
    availability:async ()=>'available',
    create:async()=>({prompt:async()=>window.fixtureReply ?? '{}',destroy(){}})
  }});
});
const page=await context.newPage();
page.on('pageerror',e=>consoleErrors.push(e.message));
try {
  await page.goto(origin+base+'participant.html?smoke=1&arm=A');
  await page.getByLabel('Your role').selectOption('OTHER');
  await page.getByRole('checkbox',{name:/I consent/}).check();
  await page.getByRole('button',{name:'Start participation'}).click();
  const next=page.getByRole('button',{name:'Reveal next task'});
  async function answer(decision,n,question) {
    await page.getByLabel('Task decision').selectOption(decision);
    await page.getByLabel('Number of requests').fill(String(n));
    if (question) await page.getByLabel('Question you would ask').selectOption(question);
    const submit=page.getByRole('button',{name:'Submit reviewed decision'});
    assert.equal(await submit.isDisabled(),true);
    await page.getByRole('checkbox',{name:/I confirm my own/}).check();
    await submit.click();
  }
  async function approveRun() {
    const launch=page.getByRole('button',{name:'Run approved verification'});
    await launch.waitFor();
    const before=postedRuns;
    assert.equal(await launch.isDisabled(),true);
    await page.getByRole('checkbox',{name:/I approve this isolated/}).check();
    await launch.click();
    await next.waitFor({timeout:35000});
    assert.equal(postedRuns,before+1);
    await page.getByText(/PostgreSQL run finished · PASS/).waitFor();
  }
  async function assist(value,usefulness='CONSIDERED') {
    await page.evaluate(value=>{window.fixtureReply=JSON.stringify(value);},value);
    const button=page.getByRole('button',{name:'Request Hybrid suggestion'});
    assert.equal(await button.isDisabled(),true);
    await page.getByRole('checkbox',{name:/I approve Firebase Hybrid/}).check();
    await button.click();
    if (usefulness) await page.getByLabel('Your assessment').selectOption(usefulness);
  }
  await next.click();
  await page.getByLabel('Number of requests').fill('2');
  await page.getByLabel('Task decision').selectOption('AT_MOST_ONE');
  await page.getByRole('button',{name:'Pause study'}).click();
  await page.reload();
  await page.getByRole('button',{name:'Resume study'}).click();
  assert.equal(await page.getByLabel('Number of requests').inputValue(),'2');
  await answer('EXACTLY_ONE',6);
  await approveRun();
  await next.click();
  await assist({scenario:'BOOKING',policy:'EXACTLY_ONE',requests:14},'REJECTED');
  assert.equal(await page.getByLabel('Task decision').inputValue(),'');
  await answer('NEEDS_CLARIFICATION',14,'EMPTY');
  await next.click();
  await answer('UNSUPPORTED',7);
  await next.click();
  await assist({scenario:'BOOKING',policy:'AT_MOST_ONE',requests:12});
  await answer('AT_MOST_ONE',12);
  await approveRun();
  await next.click();
  await assist({invalid:true},null);
  await page.getByRole('button',{name:'Record AI unavailable'}).click();
  await next.click();
  const beforeConflict=postedRuns;
  await answer('EXACTLY_ONE',12);
  await next.waitFor();
  assert.equal(postedRuns,beforeConflict);
  await next.click();
  await assist({scenario:'BOOKING',policy:'EXACTLY_ONE',requests:6});
  await answer('EXACTLY_ONE',6);
  await approveRun();
  await next.click();
  await answer('NEEDS_CLARIFICATION',14,'EMPTY');
  await page.getByRole('heading',{name:'Study complete'}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const downloading=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export study JSON'}).click();
  const download=await downloading;
  const record=JSON.parse(await readFile(await download.path(),'utf8'));
  assert.equal(record.kind,'AUTOMATED_SMOKE');
  assert.equal(record.status,'COMPLETED');
  assert.equal(record.trials.length,8);
  assert.equal(record.trials.filter(t=>t.outcome==='DB_FINISHED' && t.verdict==='PASS').length,3);
  assert.equal(record.trials.filter(t=>t.outcome==='HELD').length,3);
  assert.equal(record.trials.filter(t=>t.outcome==='AI_UNAVAILABLE').length,1);
  assert.equal(record.trials.filter(t=>t.compilerStatus==='REJECTED_ORACLE' && t.outcome==='BLOCKED').length,1);
  assert.equal(record.trials[0].validationPath,'MANUAL_TEMPLATE');
  assert.equal(record.trials[3].validationPath,'INTENT_COMPILER');
  assert.equal(record.trials[1].clarificationAddressesZeroOutcome,true);
  assert.ok(record.trials[0].timeToDatabaseApprovalMs >= record.trials[0].timeToDecisionMs);
  assert.ok(record.trials[0].elapsedMs >= record.trials[0].timeToDatabaseApprovalMs);
  assert.deepEqual(record.trials[1].correctionFields,['policy']);
  assert.equal(record.trials[1].usefulness,'REJECTED');
  assert.equal(record.trials[0].changes.decision,1);
  assert.equal(record.trials[0].changes.count,1);
  assert.equal(postedRuns,3); assert.ok(databaseReports>=3);
  assert.equal(apiPosts.filter(p=>p.path==='/api/specs/validate').length,2);
  assert.ok(apiPosts.every(({path,payload})=>(path==='/api/specs/validate'||payload.approved===true) && !('text' in payload)));
  assert.deepEqual(consoleErrors,[]);
  // Separate fixture session verifies explicit withdrawal and partial exports.
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'Erase local study record'}).click();
  await page.getByLabel('Your role').selectOption('OTHER');
  await page.getByRole('checkbox',{name:/I consent/}).check();
  await page.getByRole('button',{name:'Start participation'}).click();
  await next.click();
  await page.getByRole('button',{name:'Skip this task'}).click();
  await next.click();
  await assist({invalid:true},null);
  await page.getByRole('button',{name:'Continue using manual template'}).click();
  await answer('NEEDS_CLARIFICATION',14,'EMPTY');
  await next.waitFor();
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'Withdraw from study'}).click();
  await page.getByRole('heading',{name:'Participation ended'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Submit reviewed decision'}).count(),0);
  const partialDownload=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export study JSON'}).click();
  const partial=JSON.parse(await readFile(await (await partialDownload).path(),'utf8'));
  assert.equal(partial.status,'WITHDRAWN');
  assert.equal(partial.trials[1].performedMethod,'MANUAL_AFTER_AI_FAILURE');
  assert.equal(partial.trials[1].verifiedHybridAdvice,false);
  console.log('Automated smoke only: eight tasks, three real PostgreSQL PASS runs, held and conflicting decisions, rejected assist, unavailable AI, partial withdrawal and separate consent gates.');
} finally { await browser.close(); }
