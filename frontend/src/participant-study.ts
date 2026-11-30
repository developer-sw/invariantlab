import type { Extraction, IntentReference } from './rules';

export const protocol = 'invariantlab-participant-v1';
export type CaseId = 'h01' | 'h02' | 'h03' | 'h04';
export type Arm = 'A' | 'B';
export type Method = 'MANUAL' | 'HYBRID';
type Kind = 'PARTICIPANT' | 'AUTOMATED_SMOKE';
type Phase = 'REVIEW' | 'INFERRING' | 'COMPILING' | 'READY' | 'SUBMITTING' | 'TRACKING' | 'DONE';
export type Outcome = 'DB_FINISHED' | 'HELD' | 'BLOCKED' | 'SKIPPED' | 'AI_UNAVAILABLE' | 'API_UNAVAILABLE' | 'SUBMISSION_UNKNOWN';
export type Role = 'DEVELOPER' | 'QA' | 'STUDENT' | 'OTHER';
export type Assist = {
  state:'RETURNED'|'INVALID'|'FAILED'|'INTERRUPTED';
  source:'ON_DEVICE'|'IN_CLOUD'|null; value:Extraction|null;
  initMs:number|null; inferenceMs:number|null; totalMs:number|null;
};
export type PlanItem = { caseId:CaseId; method:Method; period:1|2 };
export type Trial = PlanItem & {
  phase:Phase; openedAt:number; endedAt:number|null; decision:IntentReference|''; countText:string;
  confirmedCount:number|null; question:string; changes:{decision:number;count:number;question:number};
  assist:Assist|null; aiStartedAt:number|null; usefulness:'CONSIDERED'|'REJECTED'|null;
  fallbackAt:number|null; validationPath:'MANUAL_TEMPLATE'|'INTENT_COMPILER'|'REFERENCE_GATE'|null;
  submittedAt:number|null; approvedAt:number|null; runApprovedAt:number|null;
  approvalAttempts:number; compilerStatus:string|null; candidate:string|null; reviewedCorrect:boolean|null;
  countCorrect:boolean|null; correctionFields:string[]; runId:string|null; runState:string|null; verdict:string|null;
  observation:unknown; outcome:Outcome|null; interruptions:number;
};
export type Study = {
  protocol:typeof protocol; kind:Kind; id:string; arm:Arm; assignment:'LINK'|'RANDOM'; role:Role;
  status:'ACTIVE'|'PAUSED'|'WITHDRAWN'|'COMPLETED'; startedAt:number; endedAt:number|null;
  consentVersion:1; hiddenIntervals:number; pauses:{start:number;end:number|null}[]; trials:Trial[];
};

// Use only at submission. Neither form is seeded with these labels.
const rubric:Record<CaseId,{decision:IntentReference;count:number}> = {
  h01:{decision:'UNSUPPORTED',count:7}, h02:{decision:'EXACTLY_ONE',count:6},
  h03:{decision:'NEEDS_CLARIFICATION',count:14}, h04:{decision:'AT_MOST_ONE',count:12}
};
export function referenceFor(id:CaseId) { return rubric[id]; }
export function plan(arm:Arm):PlanItem[] {
  const cases:CaseId[] = ['h02','h03','h01','h04'];
  const first:PlanItem[] = cases.map((caseId,i)=>({caseId, period:1,
    method:(i % 2 === 0) === (arm === 'A') ? 'MANUAL' : 'HYBRID'}));
  return [...first, ...[...first.slice(2), ...first.slice(0,2)].map((t):PlanItem=>({
    caseId:t.caseId, period:2, method:t.method === 'MANUAL' ? 'HYBRID' : 'MANUAL'
  }))];
}
export function openTrial(item:PlanItem, now:number):Trial {
  return {...item,phase:'REVIEW',openedAt:now,endedAt:null,decision:'',countText:'',confirmedCount:null,
    question:'',changes:{decision:0,count:0,question:0},assist:null,aiStartedAt:null,usefulness:null,
    fallbackAt:null,validationPath:null,
    submittedAt:null,approvedAt:null,runApprovedAt:null,approvalAttempts:0,compilerStatus:null,candidate:null,
    reviewedCorrect:null,countCorrect:null,correctionFields:[],runId:null,runState:null,verdict:null,
    observation:null,outcome:null,interruptions:0};
}
export function reviewedIntent(decision:IntentReference, requests:number):Extraction {
  return {scenario:decision === 'UNSUPPORTED' ? 'OTHER' : 'BOOKING',
    policy:decision === 'EXACTLY_ONE' || decision === 'AT_MOST_ONE' ? decision : 'UNKNOWN', requests};
}
export function scoreReview(t:Trial) {
  const expected = rubric[t.caseId];
  const countCorrect = Number(t.countText) === expected.count;
  const isBooking = t.decision === 'EXACTLY_ONE' || t.decision === 'AT_MOST_ONE';
  const reviewedCorrect = t.decision === expected.decision && (!isBooking || countCorrect);
  const reviewed = reviewedIntent(t.decision as IntentReference, Number(t.countText));
  const before = t.assist?.value;
  const correctionFields = before ? (['scenario','policy','requests'] as const).filter(k=>before[k] !== reviewed[k]) : [];
  return {countCorrect,reviewedCorrect,correctionFields};
}
export function finish(t:Trial,outcome:Outcome,now:number):Trial {
  return {...t,phase:'DONE',outcome,endedAt:now};
}
export function recover(study:Study, now:number):Study {
  const last = study.trials.at(-1);
  if (!last || last.phase === 'DONE' || study.status === 'WITHDRAWN' || study.status === 'COMPLETED') return study;
  let trial:Trial = {...last,interruptions:last.interruptions+1};
  if (trial.phase === 'INFERRING') {
    trial = {...trial,phase:'REVIEW',assist:{state:'INTERRUPTED',value:null,source:null,totalMs:null,initMs:null,inferenceMs:null}};
  } else if (trial.phase === 'COMPILING') {
    trial = {...trial,phase:'REVIEW'}; // This endpoint cannot create a run.
  } else if (trial.phase === 'SUBMITTING') {
    // The server may have accepted the run before its ID reached this browser.
    trial = finish(trial,'SUBMISSION_UNKNOWN',now);
  }
  return {...study,trials:[...study.trials.slice(0,-1),trial]};
}
export function exportStudy(study:Study, now:number) {
  const pauses = study.pauses ?? [];
  return {protocol,kind:study.kind,anonymousId:study.id,role:study.role,arm:study.arm,assignment:study.assignment,
    consentVersion:study.consentVersion,status:study.status,startedAt:study.startedAt,endedAt:study.endedAt,
    exportedAt:now,hiddenIntervals:study.hiddenIntervals,pauses,elapsedMs:(study.endedAt ?? now)-study.startedAt,
    planned:plan(study.arm),trials:study.trials.map(({candidate,...t})=>({...t,
      performedMethod:t.fallbackAt ? 'MANUAL_AFTER_AI_FAILURE' : t.method,
      verifiedHybridAdvice:t.method === 'HYBRID' && t.assist?.state === 'RETURNED' && !t.fallbackAt,
      clarificationAddressesZeroOutcome:t.decision === 'NEEDS_CLARIFICATION' && rubric[t.caseId].decision === 'NEEDS_CLARIFICATION'
        ? t.question === 'EMPTY' : null,
      elapsedMs:t.endedAt == null ? null : t.endedAt-t.openedAt,
      explicitPauseMs:pauses.reduce((sum, p)=>sum+Math.max(0,Math.min(p.end ?? now,t.endedAt ?? now)-Math.max(p.start,t.openedAt)),0),
      timeToFirstSubmissionMs:t.submittedAt == null ? null : t.submittedAt-t.openedAt,
      timeToDecisionMs:t.approvedAt == null ? null : t.approvedAt-t.openedAt,
      timeToDatabaseApprovalMs:t.runApprovedAt == null ? null : t.runApprovedAt-t.openedAt,
      timeToFinalApprovalMs:(t.runApprovedAt ?? t.approvedAt) == null ? null : (t.runApprovedAt ?? t.approvedAt)!-t.openedAt,
      compiledCandidateAvailable:candidate !== null}))};
}
