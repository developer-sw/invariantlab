import assert from 'node:assert/strict';
import test from 'node:test';
import { exportStudy, finish, openTrial, plan, protocol, recover, scoreReview } from '../src/participant-study.ts';

function session(t) {
  return {protocol,kind:'AUTOMATED_SMOKE',id:'unit-fixture',arm:'A',assignment:'LINK',role:'OTHER',
    status:'ACTIVE',startedAt:900,endedAt:null,consentVersion:1,hiddenIntervals:0,trials:[t]};
}

test('both arms present each case twice under complementary methods with a gap', () => {
  for (const arm of ['A','B']) {
    const tasks=plan(arm), other=plan(arm==='A'?'B':'A');
    assert.equal(tasks.length,8);
    for (const [i,t] of tasks.entries()) {
      assert.equal(t.caseId,other[i].caseId);
      assert.notEqual(t.method,other[i].method);
      if (i) assert.notEqual(tasks[i-1].caseId,t.caseId);
      assert.equal(tasks.filter(x=>x.caseId===t.caseId && x.method===t.method).length,1);
    }
  }
});

test('human decision and corrected fields remain separate from the model proposal', () => {
  const trial={...openTrial({caseId:'h02',period:1,method:'HYBRID'},1000),
    decision:'EXACTLY_ONE',countText:'6',assist:{value:{scenario:'BOOKING',policy:'AT_MOST_ONE',requests:2}}};
  assert.deepEqual(scoreReview(trial),{countCorrect:true,reviewedCorrect:true,correctionFields:['policy','requests']});
  assert.equal(scoreReview({...trial,countText:'2'}).reviewedCorrect,false);
  assert.equal(scoreReview({...trial,decision:'NEEDS_CLARIFICATION'}).reviewedCorrect,false);
});

test('resume preserves a known database run, and an uncertain submission cannot be posted twice', () => {
  const trial=openTrial(plan('A')[0],1000);
  const unknown=recover(session({...trial,phase:'SUBMITTING'}),1200).trials[0];
  assert.equal(unknown.outcome,'SUBMISSION_UNKNOWN');
  assert.equal(unknown.phase,'DONE');
  const tracked=recover(session({...trial,phase:'TRACKING',runId:'known-id'}),1200).trials[0];
  assert.equal(tracked.runId,'known-id');
  assert.equal(tracked.phase,'TRACKING');
  assert.equal(recover(session({...trial,phase:'INFERRING'}),1200).trials[0].assist.state,'INTERRUPTED');
});

test('exports differentiate interrupted participation, completed trial times, and automated fixtures', () => {
  const t=openTrial(plan('A')[0],1000);
  const data=exportStudy({...session(finish({...t,approvedAt:1100},'HELD',1250)),status:'WITHDRAWN',endedAt:1300},1500);
  assert.equal(data.kind,'AUTOMATED_SMOKE');
  assert.equal(data.status,'WITHDRAWN');
  assert.equal(data.trials[0].timeToDecisionMs,100);
  assert.equal(data.trials[0].elapsedMs,250);
  assert.equal(data.elapsedMs,400);
  assert.equal(data.planned.length,8);
  assert.equal(data.trials[0].compiledCandidateAvailable,false);
});
