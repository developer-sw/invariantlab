import assert from 'node:assert/strict';
import test from 'node:test';
import { exportStudy, finish, openTrial, plan, protocol, referenceFor, reviewedIntent, scoreReview } from '../src/participant-study.ts';
import { summarizeParticipantExports } from '../src/participant-summary.mjs';

// These in-memory parser inputs exercise the participant branch. No research export is written.
function fixture(id,arm,number,status,edits={}) {
  const trials = plan(arm).slice(0,number).map((item,i)=>{
    const start = (i+1)*100;
    const r = referenceFor(item.caseId);
    const held = ['NEEDS_CLARIFICATION','UNSUPPORTED'].includes(r.decision);
    const value = reviewedIntent(r.decision,r.count);
    let t = {...openTrial(item,start), decision:r.decision,countText:String(r.count),
      question:r.decision==='NEEDS_CLARIFICATION'?'EMPTY':'', approvedAt:start+1,
      runApprovedAt:held?null:start+3, compilerStatus:held?r.decision:'MATCH_IN_BOUNDED_DOMAIN',
      aiStartedAt:item.method==='HYBRID'?start+1:null,
      assist:item.method==='HYBRID'?{state:'RETURNED',value,source:'ON_DEVICE',initMs:0,inferenceMs:1,totalMs:1}:null,
      verdict:held?null:'PASS'};
    t = {...t,...scoreReview(t)};
    return {...finish(t,held?'HELD':'DB_FINISHED',start+(item.method==='HYBRID'?20:10)),...edits[i]};
  });
  return exportStudy({protocol,kind:'PARTICIPANT',id,arm,assignment:'LINK',role:'OTHER',
    status,startedAt:0,endedAt:['COMPLETED','WITHDRAWN'].includes(status)?number*100+90:null,
    consentVersion:1,hiddenIntervals:0,pauses:[],trials},number*100+95);
}

test('only unique human sessions enter assigned, period and within-person denominators',()=>{
  const first = fixture('unit-id-A','A',2,'PAUSED');
  const completed = fixture('unit-id-A','A',8,'COMPLETED');
  const fallback = {state:'FAILED',value:null,source:null,totalMs:100,initMs:null,inferenceMs:null};
  const withdrawn = fixture('unit-id-B','B',1,'WITHDRAWN',{0:{assist:fallback,fallbackAt:102}});
  const report = summarizeParticipantExports([completed,first,completed,withdrawn,{...completed,kind:'AUTOMATED_SMOKE'}]);
  assert.equal(report.exportedParticipants,2);
  assert.equal(report.excludedSmokeFiles,1); assert.equal(report.supersededOrDuplicateFiles,2);
  assert.deepEqual(report.participantStatus,{ACTIVE:0,PAUSED:0,WITHDRAWN:1,COMPLETED:1});
  assert.equal(report.byAssignedMethod.HYBRID.manualAfterAiFailure,1);
  for (const m of ['MANUAL','HYBRID']) {
    assert.deepEqual(report.byAssignedMethod[m].assignedTaskSuccess,{numerator:4,denominator:8,rate:0.5});
    assert.equal(report.byAssignedMethod[m].judgedCompletion.n,4);
    assert.equal(report.firstPeriod[m].assigned,4);
  }
  assert.equal(report.withinParticipantCase.plannedParticipantCasePairs,8);
  assert.equal(report.withinParticipantCase.judgedPairs,4);
  assert.equal(report.withinParticipantCase.hybridMinusManualCompletion.medianMs,10);
});

test('tracks observed incorrect decisions and explicit clarification quality independently of gate and PASS',()=>{
  const result = fixture('unit-id','A',2,'WITHDRAWN',{
    0:{decision:'AT_MOST_ONE',outcome:'BLOCKED',compilerStatus:'REJECTED_ORACLE',verdict:null,reviewedCorrect:false},
    1:{question:'COUNT'}
  });
  const report = summarizeParticipantExports([result]).byAssignedMethod;
  assert.equal(report.MANUAL.decisionCorrectAmongJudged.rate,0);
  assert.equal(report.MANUAL.judgedCompletion.n,1);
  assert.equal(report.HYBRID.decisionCorrectAmongJudged.rate,1);
  assert.equal(report.HYBRID.assignedTaskSuccess.numerator,0);
  assert.equal(report.HYBRID.appropriateClarificationAmongJudgedAmbiguous.rate,0);
  assert.equal(report.HYBRID.correctHoldAmongJudgedUnsupported.rate,null);
});

test('empty or smoke-only data have no estimates and contradictory snapshots fail',()=>{
  const f = fixture('unit-id','A',1,'WITHDRAWN');
  const empty = summarizeParticipantExports([{...f,kind:'AUTOMATED_SMOKE'}]);
  assert.equal(empty.exportedParticipants,0);
  assert.deepEqual(empty.byAssignedMethod.HYBRID.judgedCompletion,{n:0,medianMs:null});
  assert.equal(empty.byAssignedMethod.HYBRID.assignedTaskSuccess.rate,null);
  for (const set of [empty.byAssignedMethod, empty.firstPeriod, empty.repeatPeriod]) {
    for (const mode of Object.values(set)) {
      for (const key of ['policyCorrectAmongJudged','policyAndCountCorrectAmongJudged','javaBlockedWrongExecutableAmongJudged']) {
        assert.equal(mode[key].numerator,0);
        assert.equal(mode[key].denominator,0);
        assert.equal(mode[key].rate,null);
      }
    }
  }
  assert.throws(()=>summarizeParticipantExports([f,{...f,arm:'B'}]),/Invalid/);
  assert.throws(()=>summarizeParticipantExports([f,{...f,status:'ACTIVE',exportedAt:f.exportedAt+1}]),/Conflicting/);
  assert.throws(()=>summarizeParticipantExports([{...f,trials:[f.trials[0],f.trials[0]]}]),/Invalid ordered trial/);
});

test('frozen reference independently grades policy, all request counts and observed Java blocks',()=>{
  const conflict = {outcome:'BLOCKED',compilerStatus:'CONFLICT',verdict:null,reviewedCorrect:false};
  const oracle = {...conflict,compilerStatus:'REJECTED_ORACLE'};
  const incompleteCount = {...conflict,compilerStatus:'NEEDS_CLARIFICATION'};
  const input = fixture('unit-id','A',8,'COMPLETED',{
    0:{...oracle,decision:'AT_MOST_ONE'},                       // h02 MANUAL: wrong policy
    1:{countText:'9',countCorrect:false},                       // h03 HYBRID: correct hold, wrong count
    3:{...conflict,countText:'11',countCorrect:false},          // h04 HYBRID: wrong count
    4:{...conflict,decision:'EXACTLY_ONE'},                     // h01 HYBRID: should be unsupported
    5:{...incompleteCount,countText:'1',countCorrect:false},    // h04 MANUAL: yields a different Java status
    7:{countText:'9',countCorrect:false}                        // h03 MANUAL: correct hold, wrong count
  });
  // A defect in a stored correctness flag must not alter a comparison with the independent rubric.
  input.trials[3].countCorrect = true;
  const report = summarizeParticipantExports([input,{...input,kind:'AUTOMATED_SMOKE'}]);
  for (const mode of Object.values(report.byAssignedMethod)) {
    assert.deepEqual(mode.policyCorrectAmongJudged,{numerator:3,denominator:4,rate:0.75});
    assert.deepEqual(mode.policyAndCountCorrectAmongJudged,{numerator:1,denominator:4,rate:0.25});
    assert.equal(mode.countCorrectAmongJudged.numerator,2);
  }
  assert.deepEqual(report.byAssignedMethod.MANUAL.javaBlockedWrongExecutableAmongJudged,
    {numerator:1,denominator:2,rate:0.5,byStatus:{CONFLICT:0,REJECTED_ORACLE:1}});
  assert.deepEqual(report.byAssignedMethod.HYBRID.javaBlockedWrongExecutableAmongJudged,
    {numerator:2,denominator:2,rate:1,byStatus:{CONFLICT:2,REJECTED_ORACLE:0}});
});
