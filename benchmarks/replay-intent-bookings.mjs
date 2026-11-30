import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

// Starts two isolated booking runs. --archive saves the initial run once; otherwise prints a fresh replay.
const file = name => new URL(name, import.meta.url);
const archive = file('intent-booking-replay-20261130.json');
const save = process.argv.includes('--archive');
if (save) {
  try { await access(archive); throw new Error('Archive exists; no runs submitted.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const studyInput = await readFile(file('intent-firebase-study-20261130.json'));
const labelsInput = await readFile(file('intent-corpus.json'));
const studyHash = sha(studyInput);
const labelsHash = sha(labelsInput);
assert.equal(studyHash, 'e1842b10dbef51c1ea175f60de74d1e69083c2c171ced49a7a7d8550990366a2');
assert.equal(labelsHash, '9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0');
const study = JSON.parse(studyInput);
const labels = JSON.parse(labelsInput);
assert.equal(study.hashes.corpus, labelsHash);
const endpoint = 'http://127.0.0.1:8080/api/';

async function api(path, body, status = 200) {
  const response = await fetch(endpoint + path, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: body === undefined ? {} : {'Content-Type':'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  assert.equal(response.status, status, path);
  return response.json();
}

async function compile(id, mode, source) {
  const fixture = labels.find(row => row.id === id);
  const trials = study.trials.filter(row => row.id === id && row.method === 'EXTRACTION' && row.mode === mode);
  assert.equal(trials.length, 1);
  const trial = trials[0];
  assert.equal(trial.source, source);
  assert.equal(trial.state, 'SCORED');
  assert.equal(trial.result.schemaValid, true);
  const observed = trial.result.observed;
  const reference = {scenario:fixture.scenario, policy:fixture.expected, approvedRequests:fixture.requests};
  const result = await api('intents/compile', {extraction:JSON.stringify(observed),
    reference:reference.policy, approvedRequests:reference.approvedRequests, approved:true});
  return { trial, observed, reference, result };
}

async function runArchivedSelection(id, mode, source) {
  const {trial, observed, reference, result} = await compile(id, mode, source);
  assert.deepEqual(observed, {scenario:reference.scenario,policy:reference.policy,requests:reference.approvedRequests});
  assert.equal(result.status, 'MATCH_IN_BOUNDED_DOMAIN');
  assert.deepEqual(JSON.parse(result.candidate), trial.result.compiled.candidate);
  assert.equal(result.validation.dsl, trial.result.compiled.dsl);
  assert.deepEqual({status:result.validation.status, policyVersion:result.validation.policyVersion,
    states:result.validation.comparedStates, falseAccept:result.validation.falseAccept, falseReject:result.validation.falseReject},
    trial.result.oracle);

  // Use the verified server candidate and independently selected fixture reference.
  const submission = {scenario:'BOOKING', candidate:result.candidate, policy:reference.policy,
    approvedRequests:reference.approvedRequests, approved:true};
  const accepted = await api('runs', submission, 202);
  assert.match(accepted.id, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
  console.error('Submitted archived trial ' + trial.key + ' as local run ' + accepted.id);
  const path = 'runs/' + accepted.id;
  const deadline = Date.now() + 60000;
  let snapshot;
  do {
    snapshot = await api(path);
    if (['SUCCEEDED','FAILED','CANCELLED'].includes(snapshot.state)) break;
    await delay(150);
  } while (Date.now() < deadline);
  assert.equal(snapshot.state, 'SUCCEEDED');
  const report = await api(path + '/report');
  assert.equal(report.id, accepted.id);
  assert.equal(report.state, 'SUCCEEDED');
  assert.equal(report.verdict, 'PASS');
  assert.equal(report.error, null);
  assert.equal(report.scenario, reference.scenario);
  assert.equal(report.policy, reference.policy);
  assert.equal(report.approvedRequests, reference.approvedRequests);
  assert.equal(report.candidate, result.candidate);
  const o = report.observation;
  assert.equal(o.initialCommitted, 0);
  assert.equal(o.initialRemaining, 1);
  assert.equal(o.committed, 1);
  assert.equal(o.successes, 1);
  assert.equal(o.remaining, 0);
  assert.equal(o.slotMatch, true);
  assert.equal(o.winnerMatch, true);
  assert.equal(o.committedUsers.length, 1);
  assert.deepEqual(o.committedUsers, o.successfulUsers);
  assert.ok(Number.isInteger(o.successfulUsers[0]) && o.successfulUsers[0] >= 1 && o.successfulUsers[0] <= report.approvedRequests);
  assert.deepEqual([...o.facts].sort(), ['ALL_REQUESTS_VALID','EMPTY_SLOT','NO_EXTERNAL_FAILURE']);
  return {
    archivedTrial:trial.key, sdkSource:source, observed, independentReference:reference,
    archiveCandidateObjectMatched:true, archiveDslBytesMatched:true, oracle:trial.result.oracle,
    candidateSha256:sha(result.candidate), dslSha256:sha(result.validation.dsl), dsl:result.validation.dsl,
    accepted, report
  };
}

const executions = [
  await runArchivedSelection('h02', 'ONLY_IN_CLOUD', 'IN_CLOUD'),
  await runArchivedSelection('h04', 'PREFER_ON_DEVICE', 'ON_DEVICE')
];
assert.notEqual(executions[0].report.id, executions[1].report.id);
const conflicts = [];
for (const mode of ['ONLY_ON_DEVICE', 'PREFER_ON_DEVICE']) {
  const {trial, observed, reference, result} = await compile('h03', mode, 'ON_DEVICE');
  assert.equal(reference.policy, 'NEEDS_CLARIFICATION');
  assert.ok(['EXACTLY_ONE', 'AT_MOST_ONE'].includes(observed.policy));
  assert.equal(trial.result.guard, 'CONFLICT');
  assert.deepEqual(result, {status:'CONFLICT',candidate:null,validation:null});
  conflicts.push({archivedTrial:trial.key, sdkSource:trial.source, observed, independentReference:reference,
    compilerResult:result, runSubmitted:false});
}
const evidence = {
  protocol:'archived-compact-intent-postgres-replay-v1', completedAt:new Date().toISOString(),
  frozenStudySha256:studyHash, frozenCorpusSha256:labelsHash,
  provenance:'Replayed the normalized three fields preserved from actual SDK responses. Each Java candidate was recompiled and compared with the archived candidate object and DSL. No new inference.',
  observationBasis:'successfulUsers are acknowledgements returned by local transaction workers. committedUsers are rows independently selected by run_id from PostgreSQL.',
  newModelCalls:0, submittedBookingRuns:executions.length, compileOnlyConflicts:conflicts.length, executions, conflicts
};
const json = JSON.stringify(evidence,null,2) + '\n';
if (save) await writeFile(archive, json, {flag:'wx'});
else process.stdout.write(json);
