import { initializeApp } from 'firebase/app';
import { initializeAppCheck, getToken, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { validate, manual } from './core.mjs';
import { cases, prepareCase } from './cases.mjs';
import { modelForMode, observedSource, safeDiagnosticError, appCheckHttpStatus, aiHttpStatus, failureHint } from './sdk.mjs';
import { validateWithJava, saveTrial, loadTrials, exportBenchmark } from './measurement.mjs';
import { verifiedRuleEvidence } from './verified-rule.mjs';
const $=id=>document.getElementById(id);
let currentRule = null;
function clearRule() { currentRule=null; $('exportRule').disabled=true; }
const refresh=()=>{$('prompt').value=cases[$('case').value].text; $('consent').checked=false; clearRule(); busy(false);};
$('case').onchange=refresh;
$('consent').onchange=()=>busy(false);
refresh();
let ai; let appCheck; let last; const models=new Map();
function initialize(){
 if(ai)return;
 const config={apiKey:import.meta.env.VITE_FIREBASE_API_KEY,projectId:import.meta.env.VITE_FIREBASE_PROJECT_ID,appId:import.meta.env.VITE_FIREBASE_APP_ID};
 const key=import.meta.env.VITE_RECAPTCHA_SITE_KEY;
 if(Object.values(config).some(v=>!v)||!key)throw new Error('Fill .env.local and restart Vite.');
 if(import.meta.env.DEV && ['localhost','127.0.0.1'].includes(location.hostname))globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN=true;
 const app=initializeApp(config);
 appCheck=initializeAppCheck(app,{provider:new ReCaptchaEnterpriseProvider(key),isTokenAutoRefreshEnabled:true});
 ai=getAI(app,{backend:new GoogleAIBackend()});
}
function modelFor(mode){
 if(models.has(mode))return models.get(mode);
 const model=modelForMode(ai,mode);models.set(mode,model);return model;
}
function show(record, rule=null) {
  last=record;
  $('result').textContent=JSON.stringify(record,null,2);
  $('export').disabled=false;
  currentRule=rule;
  $('exportRule').disabled=!rule;
}
function busy(flag) {
  const documentCase = $('case').value === 'exact_document';
  for (const id of ['local','hybrid','cloud','manual','case','consent','checkApp']) {
    $(id).disabled = flag || (documentCase && (['local','cloud','manual'].includes(id)
      || (id === 'hybrid' && !$('consent').checked)));
  }
}
function refreshBenchmark() {
  try {
    const report = exportBenchmark(loadTrials(localStorage));
    $('summary').textContent = JSON.stringify({ text:report.summary, documentCapability:report.documentCapability.summary }, null, 2);
    $('benchmark').disabled = !report.trials.length;
  } catch {
    $('summary').textContent = 'Browser storage is unavailable.';
    $('benchmark').disabled = true;
  }
}
refreshBenchmark();
window.addEventListener('storage', refreshBenchmark);

async function run(requested){
  const id = $('case').value;
  let prepared;
  try { prepared = prepareCase(id, requested, $('consent').checked); }
  catch { $('state').textContent = 'Use the allowed route and approve this public synthetic input before cloud processing.'; return; }
  const { mode, content } = prepared;
  const record = { case:id, mode, source:null, initMs:null, inferenceMs:null, java:null, errorCode:null };
  const start = performance.now();
  let rule = null;
  let initStart = null, inferenceStart = null;
  busy(true);
  $('state').textContent = 'Initializing…';
  $('result').textContent = '';
  $('export').disabled = true;
  clearRule();
  try {
    initialize();
    const model = modelFor(mode);
    if (mode !== 'ONLY_IN_CLOUD') {
      initStart = performance.now();
      const initializing = model.initializeDeviceModel().then(() => { record.initMs = performance.now() - initStart; });
      if (mode === 'ONLY_ON_DEVICE') await initializing;
      else void initializing.catch(() => {});
    }
    $('state').textContent = 'Generating…';
    inferenceStart = performance.now();
    const result = await model.generateContent(content);
    record.inferenceMs = performance.now() - inferenceStart;
    record.source = observedSource(mode, result.response.inferenceSource);
    $('state').textContent = 'Checking the candidate with the Java oracle…';
    const raw = result.response.text();
    record.java = await validateWithJava(raw, fetch, body => {
      rule = verifiedRuleEvidence(raw, body, { case:id, mode, source:record.source });
    });
  } catch (error) {
    record.errorCode = safeDiagnosticError(error);
    record.httpStatus = aiHttpStatus(error);
    record.javaInputReason = error?.javaInputReason;
    if (inferenceStart !== null) record.inferenceMs ??= performance.now() - inferenceStart;
    else if (initStart !== null && mode === 'ONLY_ON_DEVICE') record.initMs ??= performance.now() - initStart;
  }
  record.totalMs = performance.now() - start;
  let trial;
  let storageNotice = '';
  try { trial = saveTrial(localStorage, record); }
  catch {
    trial = exportBenchmark([{ ...record, recordedAt: new Date().toISOString() }]).trials[0];
    storageNotice = ' Browser storage is unavailable. Export this result before closing the tab.';
  }
  show(trial, rule);
  $('state').textContent = (trial.matched ? 'Diagnostic matched the expected Java verdict.' :
    trial.scored ? 'Diagnostic disagreed with the expected Java verdict.' :
    failureHint(trial.errorCode)) + storageNotice;
  refreshBenchmark();
  busy(false);
}
$('checkApp').onclick=async()=>{
 clearRule();
 busy(true); $('result').textContent=''; $('export').disabled=true; $('state').textContent='Checking App Check…';
 const start=performance.now();
 try{
   initialize();
   const verified=Boolean((await getToken(appCheck,true)).token);
   show({check:'APP_CHECK',verified,totalMs:Math.round(performance.now()-start)});
   $('state').textContent=verified?'App Check accepted':'App Check returned no token';
 }catch(error){
   show({check:'APP_CHECK',verified:false,errorCode:safeDiagnosticError(error),httpStatus:appCheckHttpStatus(error),totalMs:Math.round(performance.now()-start)});
   $('state').textContent='App Check failed. Check local debug token registration.';
 }finally{busy(false);}
};
$('local').onclick=()=>run('LOCAL');$('hybrid').onclick=()=>run('HYBRID');$('cloud').onclick=()=>run('CLOUD');
$('manual').onclick=()=>{if($('case').value!=='exact'){$('state').textContent='Manual template only supports the explicit exact case.';return;}const start=performance.now();const verified=validate(manual(20),20);show({case:'exact',mode:'MANUAL_TEMPLATE',processingMs:performance.now()-start,verified});$('state').textContent='Template diagnostic (no AI call)';};
function download(record, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type:'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = name + '-' + Date.now() + '.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('export').onclick = () => { if (last) download(last, 'diagnostic'); };
$('exportRule').onclick = () => { if (currentRule) download(currentRule, 'diagnostic-rule'); };
$('benchmark').onclick = () => {
  try { download(exportBenchmark(loadTrials(localStorage)), 'diagnostic-benchmark'); }
  catch { $('state').textContent = 'Browser storage is unavailable.'; }
};
