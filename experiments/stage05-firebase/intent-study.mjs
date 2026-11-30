import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken } from 'firebase/app-check';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { corpus, hashes } from 'virtual:invariantlab-intent-study';
import { cases, prepareCase } from './cases.mjs';
import { modelForMode, observedSource, safeDiagnosticError, aiHttpStatus } from './sdk.mjs';
import { extractionPrompt, makeExtractionModel } from './extraction.mjs';
import { evaluateFull, evaluateExtraction, schedule } from './intent-evaluation.mjs';

const protocol = 'intent-comparison-20261130-v1';
const archiveKey = 'invariantlab:' + protocol;
const frozen = {
  corpus:'9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0',
  extraction:'bbb2ce455fdb31c2b76315efd90c05d09681e8253f123750266b5bdb866ff288',
  fullPrompt:'f7f706ce62cb00dd9fac8fd353c1322f85ef17346d7df548dd0f6be17f230374',
  fullModel:'eb274831dd4836803ef23343319eb80af2c94374fababae03c1535d2210a4025'
};
const $ = id => document.getElementById(id);
const jobs = schedule(corpus);
const fullSample = prepareCase('exact', 'LOCAL', false).content;
if (!fullSample.endsWith(cases.exact.text)) throw Error('Legacy fixed prompt changed');
const fullPrefix = fullSample.slice(0, -cases.exact.text.length);
let ai, appCheck, verified = false, running = false, stopping = false;
const models = new Map();
let report = readArchive();
function readArchive() {
  const previous = localStorage.getItem(archiveKey);
  return previous ? JSON.parse(previous) : {protocol,hashes,manual:[],trials:[],appChecks:[],quotaStopped:false};
}
function save() { localStorage.setItem(archiveKey,JSON.stringify(report)); }
function show(message) {
  const completed = report.trials.length;
  $('progress').textContent = message + ' · ' + completed + '/' + jobs.length + ' model trials recorded';
  $('run').disabled = running || !verified || !$('consent').checked || completed === jobs.length;
  $('stop').disabled = !running;
  $('check').disabled = running;
  $('consent').disabled = running;
  $('download').disabled = !completed || running;
  $('last').textContent = JSON.stringify(report.trials.at(-1) ?? {},null,2);
}
function initialize() {
  if (ai) return;
  if (!['localhost','127.0.0.1'].includes(location.hostname) || !import.meta.env.DEV) throw Error('LOCAL_DEV_REQUIRED');
  for(const [file,sha] of Object.entries(frozen)) if (hashes[file] !== sha) throw Error('FROZEN_INPUT_CHANGED');
  const e = import.meta.env;
  if (![e.VITE_FIREBASE_PROJECT_ID,e.VITE_FIREBASE_APP_ID,e.VITE_FIREBASE_API_KEY,e.VITE_RECAPTCHA_SITE_KEY].every(Boolean))
    throw Error('CONFIG_REQUIRED');
  globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  const app = initializeApp({projectId:e.VITE_FIREBASE_PROJECT_ID,appId:e.VITE_FIREBASE_APP_ID,apiKey:e.VITE_FIREBASE_API_KEY});
  appCheck = initializeAppCheck(app,{provider:new ReCaptchaEnterpriseProvider(e.VITE_RECAPTCHA_SITE_KEY),isTokenAutoRefreshEnabled:true});
  ai = getAI(app,{backend:new GoogleAIBackend()});
}
const ms = begin => Math.round(performance.now()-begin);
function safeError(error) {
  const stable = ['LOCAL_API_UNAVAILABLE','CONFIG_REQUIRED','LOCAL_DEV_REQUIRED','FROZEN_INPUT_CHANGED','JAVA_PREFLIGHT_FAILED'];
  return stable.includes(error?.message) ? error.message : safeDiagnosticError(error);
}
async function manualControl(fixture) {
  const start = performance.now();
  const raw = JSON.stringify({scenario:fixture.scenario,policy:fixture.policy,requests:fixture.requests});
  const result = await evaluateExtraction(raw,fixture);
  return {id:fixture.id,split:fixture.split,source:'PRESELECTED_REFERENCE',modelCalls:0,totalMs:ms(start),...result};
}
$('check').onclick = async () => {
  $('check').disabled = true;
  verified = false;
  const start = performance.now();
  try {
    initialize();
    const token = await getToken(appCheck,true);
    if (!token.token) throw Error('APP_CHECK_UNVERIFIED');
    const elapsed = ms(start);
    // Preflight submits no execution and confirms the real browser proxy can reach the new compiler.
    const preview = await fetch('/api/intents/compile',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({extraction:'{"scenario":"BOOKING","policy":"EXACTLY_ONE","requests":2}',reference:'EXACTLY_ONE',approvedRequests:2,approved:false})});
    if (!preview.ok || (await preview.json()).status !== 'APPROVAL_REQUIRED') throw Error('JAVA_PREFLIGHT_FAILED');
    verified = true;
    report.appChecks.push({at:new Date().toISOString(),verified:true,ms:elapsed});save();
    $('checkState').textContent='App Check verified in '+elapsed+' ms. Java independent approval gate verified.';
  } catch (e) { $('checkState').textContent='Verification failed: '+safeError(e); }
  show('Ready');
};
$('consent').onchange = () => show('Ready');
const jobKey = job => [job.index,job.fixture.id,job.method,job.mode].join('/');
async function trial(job,row) {
  const start = performance.now();
  let genStart;
  try {
    const key = job.method + '/' + job.mode;
    if (!models.has(key)) models.set(key,(job.method === 'FULL' ? modelForMode : makeExtractionModel)(ai,job.mode));
    const model = models.get(key);
    if (job.mode !== 'ONLY_IN_CLOUD') {
      const initStart = performance.now();
      const init = model.initializeDeviceModel().then(()=>ms(initStart));
      if(job.mode === 'ONLY_ON_DEVICE') row.initMs = await init;
      else void init.then(elapsed => { if(row.state === 'RUNNING') row.initMs=elapsed; }).catch(()=>{});
    }
    genStart = performance.now();
    const prompt = job.method === 'FULL' ? fullPrefix + job.fixture.text : extractionPrompt(job.fixture.text);
    const response = await model.generateContent(prompt, {timeout:120000});
    row.generationMs = ms(genStart);
    row.source = observedSource(job.mode,response.response.inferenceSource);
    const raw = response.response.text();
    const evaluate = job.method === 'FULL' ? evaluateFull : evaluateExtraction;
    row.result = await evaluate(raw,job.fixture);
    row.state = 'SCORED';
  } catch (e) {
    row.state='ERROR'; row.error=safeError(e); row.httpStatus=aiHttpStatus(e);
    if(genStart !== undefined) row.generationMs ??= ms(genStart);
    if (row.httpStatus===429 || ['QUOTA_EXCEEDED','RATE_OR_QUOTA_LIMIT'].includes(row.error)) report.quotaStopped=true;
  }
  row.totalMs=ms(start);
  row.endedAt=new Date().toISOString();
  save();
}
async function run() {
  if (!verified || !$('consent').checked || running) return;
  running=true;stopping=false;
  try {
    await navigator.locks.request(archiveKey,{ifAvailable:true},async lock=>{
      if(!lock) {show('Another tab is running this study');return;}
      report=readArchive();
      for(const old of report.trials) if(old.state==='RUNNING') {old.state='INTERRUPTED';old.error='NO_COMPLETION_RECORD';}
      save();
      for(const fixture of corpus) {
        if(report.manual.some(row=>row.id===fixture.id)) continue;
        report.manual.push(await manualControl(fixture));save();
      }
      if(!report.manual.every(row=>row.matched)) throw Error('JAVA_PREFLIGHT_FAILED');
      for(const job of jobs) {
        if(stopping) break;
        if(report.quotaStopped && job.mode!=='ONLY_ON_DEVICE') continue;
        if(report.trials.some(row=>row.key===jobKey(job))) continue;
        const row={key:jobKey(job),id:job.fixture.id,split:job.fixture.split,method:job.method,mode:job.mode,
          startedAt:new Date().toISOString(),state:'RUNNING',source:null,initMs:null,generationMs:null,totalMs:null};
        report.trials.push(row); save(); show('Running '+row.key);
        await trial(job,row);
        if(row.error==='LOCAL_API_UNAVAILABLE' || row.httpStatus===403) {stopping=true;break;}
      }
    });
  } catch(e) { $('checkState').textContent='Study error: '+safeError(e); }
  finally {running=false;show(report.quotaStopped?'Cloud-capable modes stopped on free quota/rate limit':stopping?'Stopped':'Finished');}
}
$('run').onclick=run;
$('stop').onclick=()=>{stopping=true;show('Stopping after current trial');};
$('download').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=protocol+'-'+Date.now()+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
show('Ready');
