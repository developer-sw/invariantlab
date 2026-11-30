import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { plan, protocol, referenceFor } from './participant-study.ts';

const methods = ['MANUAL', 'HYBRID'];
const statuses = ['ACTIVE', 'PAUSED', 'WITHDRAWN', 'COMPLETED'];
const outcomes = ['DB_FINISHED', 'HELD', 'BLOCKED', 'SKIPPED', 'AI_UNAVAILABLE', 'API_UNAVAILABLE', 'SUBMISSION_UNKNOWN'];
const count = (rows, predicate) => rows.filter(predicate).length;
const counts = (rows, names, field) => Object.fromEntries(names.map(name => [name, count(rows, row => row[field] === name)]));
const ratio = (n, denominator) => ({ numerator:n, denominator, rate:denominator ? n/denominator : null });

function times(values) {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b);
  const mid = Math.floor(sorted.length/2);
  return { n:sorted.length, medianMs:sorted.length % 2 ? sorted[mid] : sorted.length ? (sorted[mid-1]+sorted[mid])/2 : null };
}

function validate(record) {
  if (record.protocol !== protocol || !['PARTICIPANT', 'AUTOMATED_SMOKE'].includes(record.kind)) {
    throw Error('Unrecognized participant protocol or export kind.');
  }
  if (record.kind === 'AUTOMATED_SMOKE') return;
  const layout = plan(record.arm);
  if (!['A','B'].includes(record.arm) || typeof record.anonymousId !== 'string' || !record.anonymousId ||
      record.consentVersion !== 1 || !Number.isFinite(record.startedAt) || !Number.isFinite(record.exportedAt) ||
      !statuses.includes(record.status) || !isDeepStrictEqual(layout,record.planned) ||
      !Array.isArray(record.trials) || record.trials.length > layout.length) throw Error('Invalid participant export header or plan.');
  for (const [i,t] of record.trials.entries()) {
    const item = layout[i];
    if (!t || t.caseId !== item.caseId || t.method !== item.method || t.period !== item.period ||
        typeof t.openedAt !== 'number' || !['REVIEW','INFERRING','COMPILING','READY','SUBMITTING','TRACKING','DONE'].includes(t.phase) ||
        (t.phase === 'DONE' ? !outcomes.includes(t.outcome) || !Number.isFinite(t.endedAt) : t.outcome !== null || i < record.trials.length-1) ||
        t.performedMethod !== (t.fallbackAt == null ? t.method : 'MANUAL_AFTER_AI_FAILURE') ||
        (t.fallbackAt != null && t.method !== 'HYBRID') ||
        (t.phase === 'DONE' && !Number.isFinite(t.elapsedMs)) ||
        [t.elapsedMs,t.timeToFinalApprovalMs].some(ms => ms !== null && (!Number.isFinite(ms) || ms < 0))) {
      throw Error('Invalid ordered trial or timing in export.');
    }
  }
  if (record.status === 'COMPLETED' && (record.trials.length !== 8 || record.trials.at(-1).phase !== 'DONE')) {
    throw Error('Completed export must contain eight closed trials.');
  }
}

function assertContinues(previous,next) {
  const priorTerminal = ['WITHDRAWN','COMPLETED'].includes(previous.status);
  if ((previous.exportedAt === next.exportedAt && !isDeepStrictEqual(previous,next)) ||
      (priorTerminal && (previous.status !== next.status || !isDeepStrictEqual(previous.trials,next.trials))) ||
      previous.startedAt !== next.startedAt || previous.arm !== next.arm || previous.role !== next.role ||
      previous.trials.length > next.trials.length || previous.trials.some((t,i) =>
        t.openedAt !== next.trials[i].openedAt || (t.phase === 'DONE' && !isDeepStrictEqual(t,next.trials[i])))) {
    throw Error('Conflicting exports for the same anonymous session. Review source files.');
  }
}

function observed(t) {
  return t?.phase === 'DONE' && ['DB_FINISHED','HELD','BLOCKED'].includes(t.outcome)
    && typeof t.reviewedCorrect === 'boolean' && t.compilerStatus != null
    && (t.performedMethod === 'MANUAL' || (t.performedMethod === 'HYBRID' && t.verifiedHybridAdvice === true));
}

function success(t) {
  if (!observed(t) || !t.reviewedCorrect) return false;
  if (t.outcome === 'DB_FINISHED') return t.verdict === 'PASS';
  return t.outcome === 'HELD' && (t.decision !== 'NEEDS_CLARIFICATION' || t.clarificationAddressesZeroOutcome === true);
}

function summarizeMode(rows) {
  const opened = rows.flatMap(row => row.trial ? [row.trial] : []);
  const judged = opened.filter(observed);
  const assessments = judged.map(t=>{
    const reference = referenceFor(t.caseId);
    const policyMatches = t.decision === reference.decision;
    const countMatches = /^\d{1,3}$/.test(t.countText) && Number(t.countText) === reference.count;
    return {t,policyMatches,countMatches,strictMatch:policyMatches && countMatches};
  });
  const wrongExecutable = assessments.filter(({t,strictMatch})=>
    ['EXACTLY_ONE','AT_MOST_ONE'].includes(t.decision) && !strictMatch);
  const javaBlocks = wrongExecutable.filter(({t})=>t.outcome === 'BLOCKED'
    && ['CONFLICT','REJECTED_ORACLE'].includes(t.compilerStatus) && !t.runId);
  const clarifications = judged.filter(t => t.caseId === 'h03');
  const unsupported = judged.filter(t => t.caseId === 'h01');
  const proposed = opened.filter(t => t.assist?.state === 'RETURNED');
  return {
    assigned:rows.length, opened:opened.length, unopened:rows.length-opened.length,
    openUnfinished:count(opened,t=>t.phase !== 'DONE'),
    terminalOutcomes:counts(opened,outcomes,'outcome'),
    assignedTaskSuccess:ratio(count(judged,success),rows.length),
    decisionCorrectAmongJudged:ratio(count(judged,t=>t.reviewedCorrect),judged.length),
    policyCorrectAmongJudged:ratio(count(assessments,a=>a.policyMatches),judged.length),
    countCorrectAmongJudged:ratio(count(assessments,a=>a.countMatches),judged.length),
    policyAndCountCorrectAmongJudged:ratio(count(assessments,a=>a.strictMatch),judged.length),
    javaBlockedWrongExecutableAmongJudged:{
      ...ratio(javaBlocks.length,wrongExecutable.length),
      byStatus:counts(javaBlocks.map(a=>a.t),['CONFLICT','REJECTED_ORACLE'],'compilerStatus')
    },
    appropriateClarificationAmongJudgedAmbiguous:ratio(count(clarifications,t=>t.clarificationAddressesZeroOutcome === true),clarifications.length),
    correctHoldAmongJudgedUnsupported:ratio(count(unsupported,t=>t.decision==='UNSUPPORTED' && t.outcome==='HELD'),unsupported.length),
    dbPassesAsAssigned:count(judged,t=>t.outcome==='DB_FINISHED' && t.verdict==='PASS'),
    judgedApproval:times(judged.map(t=>t.timeToFinalApprovalMs)), judgedCompletion:times(judged.map(t=>t.elapsedMs)),
    decisionChangesAmongJudged:judged.reduce((n,t)=>n+t.changes.decision,0),
    countChangesAmongJudged:judged.reduce((n,t)=>n+t.changes.count,0),
    aiAttempted:count(opened,t=>t.aiStartedAt!=null), usableProposals:proposed.length,
    proposalSource:counts(proposed.map(t=>t.assist),['IN_CLOUD','ON_DEVICE'],'source'),
    rejectedProposals:count(proposed,t=>t.usefulness==='REJECTED'),
    correctedProposalsAmongJudged:count(judged,t=>t.correctionFields.length>0),
    unusableProposals:count(opened,t=>t.assist && t.assist.state!=='RETURNED'),
    manualAfterAiFailure:count(opened,t=>t.performedMethod==='MANUAL_AFTER_AI_FAILURE')
  };
}

function paired(sessions) {
  const comparisons = [];
  for (const s of sessions) {
    for (const caseId of ['h01','h02','h03','h04']) {
      const [manual,hybrid] = methods.map(m=>s.trials.find(t=>t.caseId===caseId && t.method===m));
      if (observed(manual) && observed(hybrid)) comparisons.push({manual,hybrid});
    }
  }
  return {
    plannedParticipantCasePairs:sessions.length*4, judgedPairs:comparisons.length,
    bothSucceeded:count(comparisons,p=>success(p.manual) && success(p.hybrid)),
    manualOnlySucceeded:count(comparisons,p=>success(p.manual) && !success(p.hybrid)),
    hybridOnlySucceeded:count(comparisons,p=>!success(p.manual) && success(p.hybrid)),
    neitherSucceeded:count(comparisons,p=>!success(p.manual) && !success(p.hybrid)),
    hybridMinusManualCompletion:times(comparisons.map(p=>p.hybrid.elapsedMs-p.manual.elapsedMs))
  };
}

export function summarizeParticipantExports(records) {
  const byId = new Map();
  let excludedSmokeFiles = 0;
  for (const r of records) {
    validate(r);
    if (r.kind === 'AUTOMATED_SMOKE') { excludedSmokeFiles++; continue; }
    const snapshots = byId.get(r.anonymousId) ?? [];
    snapshots.push(r); byId.set(r.anonymousId,snapshots);
  }
  const sessions = [...byId.values()].map(snapshots=>{
    snapshots.sort((a,b)=>a.exportedAt-b.exportedAt);
    for (let i=1;i<snapshots.length;i++) assertContinues(snapshots[i-1],snapshots[i]);
    return snapshots.at(-1);
  });
  const rows = sessions.flatMap(s=>s.planned.map((item,i)=>({...item,trial:s.trials[i]})));
  const byMethod = subset => Object.fromEntries(methods.map(m=>[m,summarizeMode(subset.filter(t=>t.method===m))]));
  return {
    protocol, filesRead:records.length, excludedSmokeFiles,
    supersededOrDuplicateFiles:records.length-excludedSmokeFiles-sessions.length,
    exportedParticipants:sessions.length, participantStatus:counts(sessions,statuses,'status'),
    arm:counts(sessions,['A','B'],'arm'), byAssignedMethod:byMethod(rows),
    firstPeriod:byMethod(rows.filter(t=>t.period===1)), repeatPeriod:byMethod(rows.filter(t=>t.period===2)),
    withinParticipantCase:paired(sessions)
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const paths = process.argv.slice(2);
    if (!paths.length) throw Error('Pass one or more participant JSON files or directories containing only study exports.');
    const files = [];
    for (const path of paths) {
      if ((await stat(path)).isDirectory()) {
        const entries = await readdir(path,{withFileTypes:true});
        files.push(...entries.filter(e=>e.isFile() && extname(e.name).toLowerCase()==='.json').map(e=>join(path,e.name)));
      } else files.push(path);
    }
    const records = [];
    for (const file of files) records.push(JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,'')));
    process.stdout.write(JSON.stringify(summarizeParticipantExports(records),null,2)+'\n');
  } catch (error) {
    process.stderr.write(error.message+'\n'); process.exitCode=1;
  }
}
