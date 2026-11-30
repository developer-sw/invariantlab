import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { strictJson, summarize } from './summarize-intent-study.mjs';

const corpusBytes = await readFile(new URL('./intent-corpus.json', import.meta.url));
const corpus = JSON.parse(corpusBytes);
const empty = () => ({ protocol:'intent-comparison-20261130-v1',
  hashes:{corpus:'9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0'},
  trials:[], manual:[], quotaStopped:false });
const index = corpus.findIndex(f=>f.split === 'holdout' && f.expected === 'NEEDS_CLARIFICATION');
const fixture = corpus[index];
function scored(method, result) {
  return { key:[index,fixture.id,method,'ONLY_IN_CLOUD'].join('/'), id:fixture.id, split:fixture.split, method,
    mode:'ONLY_IN_CLOUD', source:'IN_CLOUD', state:'SCORED', initMs:null, generationMs:15, totalMs:22, result };
}
const wrongCount = {jsonValid:true,schemaValid:true,policyCorrect:true,predicted:'NEEDS_CLARIFICATION',
  matched:false,fieldsCorrect:false,outcomeMatched:true,observed:{scenario:'BOOKING',policy:'UNKNOWN',requests:0},
  guard:'NEEDS_CLARIFICATION',cause:null,blockedProposal:false,rawChars:50,oracle:null,compiled:null};
const fullMismatch = {jsonValid:true,schemaValid:true,policyCorrect:false,predicted:null,matched:false,
  observed:{status:'READY'}, guard:'REJECTED_ORACLE', cause:null,blockedProposal:true,rawChars:120,
  oracle:{status:'REJECTED_ORACLE',policyVersion:'EXACTLY_ONE/v1',states:256,falseAccept:47,falseReject:0}};

test('counts comparable outcomes separately from extracted fields and tracks actual evidence of readiness', () => {
  const report = empty();
  report.trials.push(scored('EXTRACTION',wrongCount),scored('FULL',fullMismatch));
  const summary = summarize(report,corpus);
  assert.equal(summary.overall.scheduled,54);
  assert.equal(summary.overall.unstarted,52);
  assert.equal(summary.overall.commonOutcomeMatches,1);
  assert.equal(summary.overall.strictRecordedMatches,0);
  assert.equal(summary.overall.extractionFields.requestCountCorrect,0);
  assert.equal(summary.overall.ambiguous.observedFalseReady,1);
  assert.equal(summary.overall.validationDecisions.fullRecordedJavaOracleMismatch,1);
  assert.equal(summary.byMethod.EXTRACTION.bySample.uniqueHoldout.scheduled,12);
  assert.equal(summary.byMethod.EXTRACTION.bySample.controlRepeat.scheduled,3);
  assert.equal(summary.byMethod.EXTRACTION.byActualSource.IN_CLOUD.started,1);
  assert.equal(summary.pairedByMode.ONLY_IN_CLOUD.extractionOnlyMatched,1);
  assert.equal(summary.overall.totalMs.p50,22);
  const old = structuredClone(report);
  delete old.trials[0].result.outcomeMatched;
  assert.equal(summarize(old,corpus).overall.commonOutcomeMatches,1);
});

test('quota-gated omissions have no measured source, outcome or latency', () => {
  const report = empty();
  const first = corpus[0];
  report.quotaStopped = true;
  report.trials.push({ key:['0',first.id,'EXTRACTION','ONLY_IN_CLOUD'].join('/'),id:first.id,split:first.split,
    method:'EXTRACTION',mode:'ONLY_IN_CLOUD',state:'ERROR',source:null,error:'RATE_OR_QUOTA_LIMIT',
    httpStatus:429,initMs:null,generationMs:950,totalMs:970 });
  const stats = summarize(report,corpus);
  assert.equal(stats.overall.scored,0);
  assert.equal(stats.overall.errors,1);
  assert.equal(stats.overall.commonOutcomeRateOfScored,null);
  assert.equal(stats.overall.unstartedCloudCapableAfterQuotaSignal,35);
  assert.equal(stats.overall.unstartedOther,18);
  assert.equal(stats.overall.generationMs.n,1);
  assert.deepEqual(stats.overall.observedSources,{UNOBSERVED:1});
  assert.equal(stats.manualReferenceControls.humanTimeMeasured,false);
});

test('rejects duplicate JSON keys, duplicate observations and invalid raw metrics', () => {
  assert.throws(()=>strictJson('{"trials":[{"state":0,"\\u0073tate":1}]}'),/Duplicate JSON/);
  assert.deepEqual(strictJson('{"x":"[{}]:","y":{"x":1}}'),{x:'[{}]:',y:{x:1}});
  const row = scored('FULL',fullMismatch);
  const report = {...empty(),trials:[row,row]};
  assert.throws(()=>summarize(report,corpus),/duplicate scheduled/);
  assert.throws(()=>summarize({...empty(),trials:[{...row,totalMs:-1}]},corpus),/timing/);
  assert.throws(()=>summarize({...empty(),trials:[scored('FULL',{...fullMismatch,
    oracle:{...fullMismatch.oracle,falseAccept:257}})]},corpus),/oracle counts/);
});
