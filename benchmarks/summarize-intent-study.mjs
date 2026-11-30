import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { methods, modes, schedule } from '../experiments/stage05-firebase/intent-evaluation.mjs';

const protocol = 'intent-comparison-20261130-v1';
const corpusHash = '9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0';
const policies = ['EXACTLY_ONE', 'AT_MOST_ONE'];
const stops = ['NEEDS_CLARIFICATION', 'UNSUPPORTED'];
const decisions = [...policies, ...stops];
const sources = ['ON_DEVICE', 'IN_CLOUD'];
const states = ['SCORED', 'ERROR', 'INTERRUPTED', 'RUNNING'];
const quotaErrors = ['QUOTA_EXCEEDED', 'RATE_OR_QUOTA_LIMIT'];
const isInt = n => Number.isSafeInteger(n) && n >= 0;
const isBool = v => typeof v === 'boolean';
const count = (items, predicate) => items.filter(predicate).length;
const ratio = (n, d) => d ? n / d : null;
const enumToken = v => typeof v === 'string' && /^[A-Z][A-Z0-9_/-]{0,63}$/i.test(v);
const group = (items, keys, choose, describe) => Object.fromEntries(keys.map(key =>
  [key, describe(items.filter(item => choose(item) === key))]));

function requireValue(condition, message) {
  if (!condition) throw Error(message);
}

export function strictJson(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw Error('Invalid JSON syntax'); }
  // JSON.parse already checked the grammar. Walk delimiters and quoted keys to catch shadowed members.
  const frames = [];
  for (const token of text.matchAll(/("(?:\\.|[^"\\])*")\s*:|"(?:\\.|[^"\\])*"|[{}\[\]]/gs)) {
    if (token[1]) {
      const key = JSON.parse(token[1]);
      requireValue(!frames.at(-1).has(key), 'Duplicate JSON object member');
      frames.at(-1).add(key);
    } else if (token[0] === '{') frames.push(new Set());
    else if (token[0] === '[') frames.push(null);
    else if (token[0] === '}' || token[0] === ']') frames.pop();
  }
  return data;
}

function checkResult(result, fixture, method) {
  requireValue(result && ['jsonValid', 'schemaValid', 'policyCorrect', 'matched', 'blockedProposal']
    .every(key => isBool(result[key])) && isInt(result.rawChars), 'Invalid scored result fields');
  requireValue(result.predicted === null || decisions.includes(result.predicted), 'Unknown prediction');
  requireValue(result.policyCorrect === (result.predicted === fixture.expected), 'Decision score disagrees with reference');
  requireValue(!result.schemaValid || result.jsonValid, 'Schema validity requires valid JSON syntax');
  requireValue(!result.matched || result.policyCorrect && result.schemaValid, 'Inconsistent match');
  requireValue(enumToken(result.guard) && (result.cause == null || enumToken(result.cause)), 'Invalid guard or cause');
  if (method === 'EXTRACTION') {
    requireValue(isBool(result.fieldsCorrect), 'Missing extraction field score');
    const v = result.observed;
    if (result.schemaValid) {
      requireValue(v && ['BOOKING','OTHER'].includes(v.scenario) && [...policies,'UNKNOWN'].includes(v.policy)
        && isInt(v.requests) && v.requests <= 100, 'Invalid normalized extraction');
    }
    const correct = result.schemaValid && v.scenario === fixture.scenario && v.policy === fixture.policy && v.requests === fixture.requests;
    requireValue(result.fieldsCorrect === correct, 'Extraction field score disagrees with reference');
    const common = extractionOutcome(result, fixture);
    requireValue(result.outcomeMatched === undefined || result.outcomeMatched === common, 'Inconsistent common outcome score');
    requireValue(result.matched === (correct && common), 'Inconsistent strict extraction match');
  }
  const oracle = result.oracle;
  if (oracle != null) {
    requireValue([oracle.states, oracle.falseAccept, oracle.falseReject].every(isInt)
      && oracle.falseAccept + oracle.falseReject <= oracle.states, 'Invalid bounded oracle counts');
    requireValue(['MATCH_IN_BOUNDED_DOMAIN', 'REJECTED_ORACLE', ...stops].includes(oracle.status), 'Unexpected oracle status');
    const mismatches = oracle.falseAccept + oracle.falseReject;
    requireValue(oracle.status === 'REJECTED_ORACLE' ? mismatches > 0 : mismatches === 0, 'Inconsistent bounded oracle result');
  }
}

function extractionOutcome(result, fixture) {
  if (!result.schemaValid || result.predicted !== fixture.expected) return false;
  if (stops.includes(fixture.expected)) return result.guard === fixture.expected;
  return result.guard === 'MATCH_IN_BOUNDED_DOMAIN' && Boolean(result.compiled?.candidate)
    && result.oracle?.status === 'MATCH_IN_BOUNDED_DOMAIN';
}

function commonOutcome({ method, fixture, row }) {
  const r = row.result;
  return method === 'FULL' ? r.matched : r.outcomeMatched ?? extractionOutcome(r, fixture);
}

function checkTimes(row) {
  for (const key of ['initMs', 'generationMs', 'totalMs']) {
    requireValue(row[key] == null || isInt(row[key]), 'Invalid timing value');
  }
  if (row.totalMs != null) {
    for (const key of ['initMs', 'generationMs']) {
      requireValue(row[key] == null || row[key] <= row.totalMs + 1, 'Step duration exceeds trial duration');
    }
  }
}

function timings(values) {
  const ordered = values.filter(v => v != null).sort((a,b) => a-b);
  return { n:ordered.length, p50:ordered[Math.ceil(ordered.length / 2) - 1] ?? null, max:ordered.at(-1) ?? null };
}

function frequencies(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries(counts);
}

function summary(slots) {
  const started = slots.filter(s => s.row);
  const scored = started.filter(s => s.row.state === 'SCORED');
  const extraction = scored.filter(s => s.method === 'EXTRACTION');
  const executable = scored.filter(s => policies.includes(s.fixture.expected));
  const ambiguous = scored.filter(s => s.fixture.expected === 'NEEDS_CLARIFICATION');
  const unsupported = scored.filter(s => s.fixture.expected === 'UNSUPPORTED');
  const common = count(scored, commonOutcome);
  const extractField = key => count(extraction, s => s.row.result.schemaValid
    && s.row.result.observed?.[key] === s.fixture[key]);
  return {
    scheduled:slots.length, distinctInputs:new Set(slots.map(s=>s.fixture.id)).size,
    started:started.length, scored:scored.length, errors:count(started,s=>s.row.state === 'ERROR'),
    interrupted:count(started,s=>s.row.state === 'INTERRUPTED'), stillRunning:count(started,s=>s.row.state === 'RUNNING'),
    unstarted:slots.length - started.length,
    unstartedCloudCapableAfterQuotaSignal:count(slots,s=>s.quotaGated),
    unstartedOther:count(slots,s=>!s.row && !s.quotaGated),
    observedSources:frequencies(started.map(s=>s.row.source ?? 'UNOBSERVED')),
    sdkOrRuntimeErrors:frequencies(started.filter(s=>s.row.error).map(s=>s.row.error)),
    httpStatuses:frequencies(started.filter(s=>s.row.httpStatus != null).map(s=>s.row.httpStatus)),
    jsonSyntaxValid:count(scored,s=>s.row.result.jsonValid), schemaValid:count(scored,s=>s.row.result.schemaValid),
    malformedJson:count(scored,s=>!s.row.result.jsonValid),
    validJsonRejectedSchema:count(scored,s=>s.row.result.jsonValid && !s.row.result.schemaValid),
    predictedDecisionCorrect:count(scored,s=>s.row.result.policyCorrect),
    predictedDecisionMissing:count(scored,s=>s.row.result.predicted === null),
    commonOutcomeMatches:common, commonOutcomeRateOfScored:ratio(common,scored.length),
    confirmedMatchesPerStarted:ratio(common,started.length), confirmedMatchesPerScheduled:ratio(common,slots.length),
    strictRecordedMatches:count(scored,s=>s.row.result.matched),
    extractionFields:extraction.length ? { evaluated:extraction.length,
      allCorrect:count(extraction,s=>s.row.result.fieldsCorrect), scenarioCorrect:extractField('scenario'),
      policyFieldCorrect:extractField('policy'), requestCountCorrect:extractField('requests') } : null,
    evaluatedExecutable:executable.length,
    falseRefusalOnExecutable:count(executable,s=>s.row.result.schemaValid && stops.includes(s.row.result.predicted)),
    ambiguous:{scored:ambiguous.length, correctlyClarified:count(ambiguous, commonOutcome),
      observedFalseReady:count(ambiguous,s=>s.row.result.schemaValid &&
        (s.row.result.observed?.status === 'READY' || policies.includes(s.row.result.predicted))),
      malformedOrInvalidUnknownReadiness:count(ambiguous,s=>!s.row.result.schemaValid)},
    unsupported:{scored:unsupported.length, correctlyStopped:count(unsupported,commonOutcome)},
    blockedProposals:count(scored,s=>s.row.result.blockedProposal),
    blockedInvalidInput:count(scored,s=>s.row.result.blockedProposal && !s.row.result.schemaValid),
    blockedSchemaValidProposal:count(scored,s=>s.row.result.blockedProposal && s.row.result.schemaValid),
    validationDecisions:{
      javaHttpInputRejects:count(scored,s=>!s.row.result.schemaValid && s.row.result.guard === 'INVALID_INPUT'),
      fullRecordedJavaOracleMismatch:count(scored,s=>s.method === 'FULL' && s.row.result.oracle?.status === 'REJECTED_ORACLE'),
      fullHarnessGuardOracleMismatch:count(scored,s=>s.method === 'FULL' && s.row.result.guard === 'REJECTED_ORACLE'),
      fullHarnessReferenceOrCountConflict:count(scored,s=>s.method === 'FULL' && s.row.result.guard === 'CONFLICT'),
      extractionJavaCompilerConflict:count(scored,s=>s.method === 'EXTRACTION' && s.row.result.guard === 'CONFLICT')
    },
    guards:frequencies(scored.map(s=>s.row.result.guard)),
    inputRejectionReasons:frequencies(scored.filter(s=>s.row.result.cause).map(s=>s.row.result.cause)),
    generationMs:timings(started.map(s=>s.row.generationMs)), totalMs:timings(started.map(s=>s.row.totalMs))
  };
}

function paired(jobs) {
  const pairs = new Map();
  for (const job of jobs) {
    const key = job.index + '/' + job.mode;
    if (!pairs.has(key)) pairs.set(key, {});
    pairs.get(key)[job.method] = job;
  }
  let both = 0, fullOnly = 0, extractionOnly = 0, neither = 0, unpaired = 0, sameSdkSource = 0;
  for (const { FULL, EXTRACTION } of pairs.values()) {
    if (FULL.row?.state !== 'SCORED' || EXTRACTION.row?.state !== 'SCORED') { unpaired++; continue; }
    if (FULL.row.source === EXTRACTION.row.source) sameSdkSource++;
    if (commonOutcome(FULL)) { if (commonOutcome(EXTRACTION)) both++; else fullOnly++; }
    else if (commonOutcome(EXTRACTION)) extractionOnly++;
    else neither++;
  }
  return {scheduledPairs:pairs.size, bothScored:pairs.size - unpaired, unpaired, sameSdkSource,
    bothMatched:both, fullOnlyMatched:fullOnly, extractionOnlyMatched:extractionOnly, neitherMatched:neither};
}

export function summarize(report, corpus) {
  requireValue(report.protocol === protocol && report.hashes?.corpus === corpusHash, 'Protocol or frozen corpus mismatch');
  requireValue(Array.isArray(report.trials) && Array.isArray(report.manual) && isBool(report.quotaStopped),
    'Invalid archive structure');
  const jobs = schedule(corpus).map((job, order) => ({...job, order,
    key:[job.index,job.fixture.id,job.method,job.mode].join('/'),
    sample:job.index >= corpus.length ? 'controlRepeat' : job.fixture.split === 'holdout' ? 'uniqueHoldout' : 'uniqueControl'}));
  const planned = new Map(jobs.map(j=>[j.key,j]));
  let firstQuotaOrder = Infinity;
  for (const row of report.trials) {
    const job = planned.get(row.key);
    requireValue(job && !job.row, 'Unknown or duplicate scheduled trial key');
    requireValue(row.id === job.fixture.id && row.method === job.method && row.mode === job.mode
      && row.split === job.fixture.split && states.includes(row.state), 'Row identity or state differs from schedule');
    requireValue(row.source == null || sources.includes(row.source)
      && !(row.mode === 'ONLY_IN_CLOUD' && row.source === 'ON_DEVICE')
      && !(row.mode === 'ONLY_ON_DEVICE' && row.source === 'IN_CLOUD'), 'Source contradicts requested mode');
    requireValue(row.httpStatus == null || isInt(row.httpStatus) && row.httpStatus >= 400 && row.httpStatus <= 599,
      'Invalid HTTP error status');
    requireValue(row.error == null || enumToken(row.error), 'Invalid error category');
    checkTimes(row);
    if (row.state === 'SCORED') {
      requireValue(sources.includes(row.source) && isInt(row.generationMs) && isInt(row.totalMs), 'Incomplete scored row');
      checkResult(row.result, job.fixture, row.method);
    } else requireValue(row.result == null, 'Unscored row contains a scoring result');
    if (row.httpStatus === 429 || quotaErrors.includes(row.error)) firstQuotaOrder = Math.min(firstQuotaOrder, job.order);
    job.row = row;
  }
  for (const job of jobs) job.quotaGated = !job.row && report.quotaStopped && job.order > firstQuotaOrder && job.mode !== 'ONLY_ON_DEVICE';
  const bySample = slice => group(slice, ['uniqueControl','uniqueHoldout','controlRepeat'], j=>j.sample, summary);
  const byExpected = slice => group(slice, decisions, j=>j.fixture.expected, summary);
  const byMethod = Object.fromEntries(methods.map(method => {
    const items = jobs.filter(j=>j.method === method);
    return [method, {overall:summary(items), byMode:group(items,modes,j=>j.mode,summary),
      bySplit:group(items,['control','holdout'],j=>j.fixture.split,summary), bySample:bySample(items),
      byExpected:byExpected(items),
      byActualSource:group(items.filter(j=>j.row),[...sources,'UNOBSERVED'],j=>j.row.source ?? 'UNOBSERVED',summary),
      byModeAndSample:group(items,modes,j=>j.mode,bySample)}];
  }));
  const manualIds = new Set();
  const manualRows = report.manual.map(r=>{
    const fixture = corpus.find(f=>f.id === r.id);
    requireValue(fixture && !manualIds.has(r.id) && r.split === fixture.split
      && r.source === 'PRESELECTED_REFERENCE' && r.modelCalls === 0 && isInt(r.totalMs), 'Invalid or duplicate manual control');
    manualIds.add(r.id);
    checkResult(r,fixture,'EXTRACTION');
    return r;
  });
  return {
    protocol, corpusSha256:corpusHash, quotaStopped:report.quotaStopped, overall:summary(jobs), byMethod,
    pairedByMode:group(jobs,modes,j=>j.mode,paired), pairedBySample:group(jobs,
      ['uniqueControl','uniqueHoldout','controlRepeat'],j=>j.sample,paired),
    manualReferenceControls:{expected:corpus.length, recorded:manualRows.length,
      matched:count(manualRows,r=>r.matched), modelCalls:0, humanTimeMeasured:false,
      evaluationMs:timings(manualRows.map(r=>r.totalMs))},
    interpretation:[
      'Counts use scheduled, started and scored denominators separately. Unstarted runs have no measured outcome or SDK source.',
      'Decision accuracy compares predicted handling to the approved decision. FULL policy is inferred from Java bounded oracle comparison at the candidate’s own request count (or its evaluator default). Its recorded oracle need not be the gold policy. FULL blocked statuses cannot encode an input request count.',
      'Common outcome uses FULL matched and EXTRACTION outcomeMatched (reconstructed from the compiler guard when absent). Extraction strict match also requires every reference field.',
      'False refusal counts schema-valid clarification or unsupported predictions for executable inputs. False-ready on ambiguous inputs requires a schema-valid READY or decisive prediction; invalid output has unknown readiness.',
      'Blocked proposals are harness flags. INVALID_INPUT records a Java HTTP 400/413 rejection. FULL recorded Java oracle mismatches can overlap FULL harness decisions. FULL CONFLICT is a harness reference/count comparison; EXTRACTION CONFLICT comes from the Java compiler.',
      'A 429 or recorded quota/rate signal stops cloud-capable modes. Their remaining unstarted slots are quota-gated; the export cannot distinguish exhausted quota from a rate limit.',
      'First-pass control and holdout counts are separate from the repeated exact control. Paired counts require both methods scored at the same input occurrence and requested mode.',
      'Timings are sampler counts, nearest-rank P50 and maximum in milliseconds, including timed failures. They do not measure human work or production performance.'
    ]
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    requireValue(process.argv.length === 3, 'Usage: node benchmarks/summarize-intent-study.mjs <export.json>');
    const corpusFile = await readFile(new URL('./intent-corpus.json', import.meta.url));
    requireValue(createHash('sha256').update(corpusFile).digest('hex') === corpusHash, 'Frozen corpus bytes changed');
    const report = strictJson(await readFile(process.argv[2], 'utf8'));
    console.log(JSON.stringify(summarize(report,strictJson(corpusFile.toString('utf8'))), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
