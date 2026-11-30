import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { manualCandidate } from '../frontend/src/rules.ts';

// Run with Node 24. Stdout is a fresh machine-only measurement. --archive creates the dated evidence once.
const file = name => new URL(name, import.meta.url);
const digest = value => createHash('sha256').update(value).digest('hex');
const input = await readFile(file('intent-corpus.json'));
const corpusHash = digest(input);
assert.equal(corpusHash, '9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0');
const corpus = JSON.parse(input);
assert.equal(corpus.length, 8);
assert.equal(new Set(corpus.map(row => row.id)).size, 8);
const endpoint = 'http://127.0.0.1:8080/api/';
const elapsed = start => Number((performance.now() - start).toFixed(4));
const decisive = new Set(['EXACTLY_ONE', 'AT_MOST_ONE']);

async function post(path, body) {
  const start = performance.now();
  const response = await fetch(endpoint + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: {'Content-Type':'application/json', Accept:'application/json'}, body: JSON.stringify(body)
  });
  assert.equal(response.status, 200, path);
  const result = await response.json();
  return { result, elapsedMs: elapsed(start) };
}

// Java has validated both inputs. Sort commutative AND clauses and OR branches
// while retaining field, operator, literal, scenario grammar and request count.
function semanticForm(raw) {
  const candidate = JSON.parse(raw);
  const alternatives = candidate.alternatives ?? [candidate.assertions];
  const branches = alternatives.map(clauses =>
    clauses.map(({field,op,value}) => [field, op, value].join(' ')).sort().join(' AND ')
  ).sort();
  return { status: candidate.status, requests: candidate.parallelRequests, branches };
}

function checkMatch(validation, row) {
  assert.equal(validation.status, 'MATCH_IN_BOUNDED_DOMAIN', row.id);
  assert.equal(validation.policyVersion, row.expected + '/v1', row.id);
  assert.equal(validation.comparedStates, 256, row.id);
  assert.equal(validation.falseAccept, 0, row.id);
  assert.equal(validation.falseReject, 0, row.id);
  assert.equal(validation.witness, null, row.id);
}

const evidence = [];
for (const {id, split, expected, requests, scenario, policy} of corpus) {
  const start = performance.now();
  const row = { id, split, expected, requests, scenario, policy };
  const ready = decisive.has(expected);
  let raw = null;
  let validation = null;
  let templateBuildMs = null;
  let javaValidationMs = null;
  if (ready) {
    const buildStart = performance.now();
    raw = manualCandidate(requests, expected);
    templateBuildMs = elapsed(buildStart);
    const manual = await post('specs/validate', { candidate: raw, policy: expected, approvedRequests: requests });
    validation = manual.result;
    javaValidationMs = manual.elapsedMs;
    checkMatch(validation, row);
  } else {
    assert.ok(['UNSUPPORTED','NEEDS_CLARIFICATION'].includes(expected), id);
  }

  const manualPipelineMs = elapsed(start);
  const independent = await post('intents/compile', {
    extraction: JSON.stringify({scenario, policy, requests}),
    reference: expected, approvedRequests: requests, approved: true
  });
  const compiled = independent.result;
  let equivalence = null;
  if (ready) {
    assert.equal(compiled.status, 'MATCH_IN_BOUNDED_DOMAIN', id);
    checkMatch(compiled.validation, row);
    const manualForm = semanticForm(raw);
    const compiledForm = semanticForm(compiled.candidate);
    assert.deepEqual(manualForm, compiledForm, id);
    const branchCount = expected === 'AT_MOST_ONE' ? 2 : 1;
    assert.equal(manualForm.branches.length, branchCount, id);
    equivalence = {
      comparedStatesPerValidator: 256, falseAcceptPerValidator: 0, falseRejectPerValidator: 0,
      branches: branchCount, assertionsPerBranch: manualForm.branches.map(clauses => clauses.split(' AND ').length),
      manualRuleSha256: digest(JSON.stringify(manualForm)), compiledRuleSha256: digest(JSON.stringify(compiledForm))
    };
    assert.ok(equivalence.assertionsPerBranch.every(n => n === 5), id);
  } else {
    assert.equal(compiled.status, expected, id);
    assert.equal(compiled.candidate, null, id);
    assert.equal(compiled.validation, null, id);
  }
  evidence.push({
    ...row, manuallySelected: expected, templateInvoked: ready, manualCandidatePresent: raw !== null,
    manualValidationStatus: validation?.status ?? null, manualDecision: ready ? validation.status : expected,
    compilerStatus: compiled.status, compilerCandidatePresent: compiled.candidate !== null, equivalence,
    machineMs: {templateBuild: templateBuildMs, javaManualValidationRoundTrip: javaValidationMs,
      manualPipeline: manualPipelineMs, javaIntentCompilerRoundTrip: independent.elapsedMs}
  });
}

const output = {
  protocol: 'preselected-manual-template-comparison-v1', completedAt: new Date().toISOString(),
  corpusSha256: corpusHash, frontendRulesSha256: digest(await readFile(file('../frontend/src/rules.ts'))),
  node: process.version, endpoint, modelCalls: 0, dbRuns: 0, humanTrials: 0,
  inputBasis: 'The harness supplies the known reference selections and counts. It does not interpret the requirement text.',
  timingBasis: 'One client wall-clock sample per case, including local HTTP and Java processing. Held cases only select the recorded reference. Human reading, policy selection, typing and browser interaction are unmeasured.',
  scope: 'For decisive labels the actual TypeScript manualCandidate generated the candidate, which Java validated independently. For held labels the harness withheld template generation. All eight selections were checked against the Java intent compiler.',
  matched: evidence.length, total: corpus.length, runnable: evidence.filter(row => row.templateInvoked).length,
  held: evidence.filter(row => !row.templateInvoked).length, cases: evidence
};
const json = JSON.stringify(output, null, 2) + '\n';
if (process.argv.includes('--archive')) {
  await writeFile(file('manual-intent-template-20261130.json'), json, {flag:'wx'});
  console.log('Archived ' + output.matched + '/' + output.total + ' preselected decisions.');
} else {
  process.stdout.write(json);
}
