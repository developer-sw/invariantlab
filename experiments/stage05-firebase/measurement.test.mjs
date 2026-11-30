import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBenchmark, loadTrials, saveTrial, validateWithJava } from './measurement.mjs';

const compared = { status: 'MATCH_IN_BOUNDED_DOMAIN', falseAccept: 0, falseReject: 0, comparedStates: 256,
  policyVersion: 'EXACTLY_ONE/v1' };
const exact = { case: 'exact', mode: 'ONLY_ON_DEVICE', source: 'ON_DEVICE', initMs: 10, inferenceMs: 20, totalMs: 35, java: compared };

function storage() {
  const entries = new Map();
  return {
    get length() { return entries.size; },
    key(index) { return Array.from(entries.keys())[index] ?? null; },
    getItem(key) { return entries.get(key) ?? null; },
    setItem(key, value) { entries.set(key, String(value)); }
  };
}

test('passes raw spelling to Java via the fixed independent policy and exports only structured counters', async () => {
  const raw = '{"status":"READY","status":"UNSUPPORTED","parallelRequests":0,"assertions":[]}';
  const result = await validateWithJava(raw, async (url, options) => {
    assert.equal(url, '/api/specs/validate');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.deepEqual(JSON.parse(options.body), { candidate: raw, policy: 'EXACTLY_ONE', approvedRequests: 20 });
    return Response.json({ ...compared, witness: 'fixture-secret', dsl: 'fixture-secret' });
  });
  assert.deepEqual(result, compared);
  assert.ok(!JSON.stringify(result).includes('fixture-secret'));
});

test('distinguishes invalid candidates from server outages without copying exception or response text', async () => {
  const checks = [
    [() => Promise.reject(new Error('fixture-secret')), 'JAVA_UNAVAILABLE'],
    [() => Response.json({ error: 'fixture-secret' }, { status: 400 }), 'JAVA_INPUT_REJECTED'],
    [() => Response.json({ error: 'fixture-secret' }, { status: 503 }), 'JAVA_UNAVAILABLE'],
    [() => Response.json({ ...compared, falseAccept: 1 }), 'JAVA_RESPONSE_INVALID'],
    [() => Response.json({ ...compared, comparedStates: '256' }), 'JAVA_RESPONSE_INVALID'],
    [() => new Response('<html>fixture-secret</html>'), 'JAVA_RESPONSE_INVALID']
  ];
  for (const [fetcher, code] of checks) {
    await assert.rejects(validateWithJava('{}', fetcher), error => error.code === code && error.message === code);
  }
  await assert.rejects(validateWithJava('q'.repeat(4097), () => assert.fail('size check should precede fetch')),
    { code: 'JAVA_INPUT_REJECTED' });
});

test('records all three fixed expected outcomes, a semantic mismatch, and a malformed output', () => {
  const db = storage();
  saveTrial(db, exact);
  for (const [id, status] of [['ambiguous', 'NEEDS_CLARIFICATION'], ['unsupported', 'UNSUPPORTED']]) {
    saveTrial(db, { ...exact, case: id, java: { ...compared, status, comparedStates: 0 } });
  }
  saveTrial(db, { ...exact, case: 'ambiguous' });
  saveTrial(db, { ...exact, java: null, errorCode: 'JAVA_INPUT_REJECTED' });
  const output = exportBenchmark(loadTrials(db));
  assert.equal(output.summary.scored, 5);
  assert.equal(output.summary.javaValidated, 4);
  assert.equal(output.summary.matches, 3);
  assert.equal(output.summary.mismatches, 2);
  assert.equal(output.summary.accuracyAllAttempts, 3 / 5);
  assert.equal(output.byCase.ambiguous.matches, 1);
  assert.equal(output.byCase.ambiguous.attempts, 2);
});

test('includes timed failed attempts in percentiles; unobserved source and phases stay unknown', () => {
  const db = storage();
  saveTrial(db, exact);
  saveTrial(db, { ...exact, mode: 'PREFER_ON_DEVICE', source: 'IN_CLOUD', initMs: null, inferenceMs: 45, totalMs: 50 });
  saveTrial(db, { ...exact, source: null, java: null, initMs: 90, inferenceMs: null, totalMs: 90, errorCode: 'ai/request-error' });
  const output = exportBenchmark(loadTrials(db));
  assert.equal(output.summary.attempts, 3);
  assert.equal(output.summary.scored, 2);
  assert.equal(output.summary.unscoredFailures, 1);
  assert.equal(output.summary.accuracyScored, 1);
  assert.equal(output.summary.accuracyAllAttempts, 2 / 3);
  assert.equal(output.byMode.ONLY_ON_DEVICE.attempts, 2);
  assert.equal(output.bySource.ON_DEVICE.attempts, 1);
  assert.equal(output.bySource.UNOBSERVED.attempts, 1);
  assert.deepEqual(output.summary.latencyMs.totalMs, { n: 3, p50: 50, p95: 90 });
  assert.deepEqual(output.summary.latencyMs.inferenceMs, { n: 2, p50: 20, p95: 45 });
  assert.deepEqual(output.bySource.UNOBSERVED.latencyMs.inferenceMs, { n: 0, p50: null, p95: null });
  assert.equal(output.byMode.ONLY_IN_CLOUD.accuracyScored, null);
});

test('drops unrecognized/malformed local rows and free text on both write and read', () => {
  const db = storage();
  const saved = saveTrial(db, { ...exact, raw: 'fixture-secret', prompt: 'fixture-secret', java: { ...compared, dsl: 'fixture-secret' } });
  assert.ok(!JSON.stringify(saved).includes('fixture-secret'));
  const key = db.key(0);
  db.setItem(key, JSON.stringify({ ...saved, credential: 'fixture-secret', errorCode: 'ai/fixture-secret' }));
  db.setItem('invariantlab:stage5:trial:v1:broken', 'broken');
  db.setItem('invariantlab:stage5:trial:v1:shape', '{"case":"fixture-secret"}');
  db.setItem('unrelated-store', 'fixture-secret');
  const output = exportBenchmark(loadTrials(db));
  assert.ok(!JSON.stringify(output).includes('fixture-secret'));
  assert.equal(output.summary.attempts, 1);
  assert.equal(output.trials[0].errorCode, 'DIAGNOSTIC_FAILED');
  assert.throws(() => saveTrial(db, { ...exact, mode: 'MANUAL_TEMPLATE' }));
});

test('requires both a verified route and the server result before awarding an accuracy match', () => {
  const db = storage();
  assert.equal(saveTrial(db, { ...exact, source: null }).matched, false);
  assert.equal(saveTrial(db, { ...exact, source: 'IN_CLOUD' }).matched, false);
  assert.equal(saveTrial(db, { ...exact, java: null }).matched, false);
  const output = exportBenchmark(loadTrials(db));
  assert.equal(output.summary.unscoredFailures, 3);
  assert.equal(output.summary.matches, 0);
  assert.equal(output.summary.accuracyScored, null);
});

test('document capability trials never enter text-mode, text-source or text latency distributions', () => {
  const db = storage();
  saveTrial(db, exact);
  saveTrial(db, { ...exact, case:'exact_document', mode:'PREFER_ON_DEVICE', source:'IN_CLOUD', totalMs:500 });
  assert.throws(() => saveTrial(db,{ ...exact, case:'exact_document' }));
  const result = exportBenchmark(loadTrials(db));
  assert.equal(result.totalRecordedAttempts, 2);
  assert.equal(result.summaryModality, 'TEXT');
  assert.equal(result.summary.attempts, 1);
  assert.equal(result.bySource.IN_CLOUD.attempts, 0);
  assert.equal(result.byMode.PREFER_ON_DEVICE.attempts, 0);
  assert.equal(result.summary.latencyMs.totalMs.p95, exact.totalMs);
  assert.equal(result.documentCapability.bySource.IN_CLOUD.matches, 1);
  assert.equal(result.documentCapability.summary.latencyMs.totalMs.p95, 500);
  assert.equal(result.byCase.exact_document.matches, 1);
  assert.equal(result.trials.find(row => row.case === 'exact_document').modality, 'TEXT_DOCUMENT');
});

test('retain category alone for Java input rejection and sanitize any reloaded metadata', async () => {
  const raw = '{"status":"READY","parallelRequests":8,"assertions":[]}';
  await assert.rejects(validateWithJava(raw, async () => Response.json(
    { error:'Candidate request count differs from approval', extra:'private' }, { status:400 })),
    error => error.code === 'JAVA_INPUT_REJECTED' && error.javaInputReason === 'REQUEST_COUNT_MISMATCH'
      && !JSON.stringify(error).includes('private'));
  const db = storage();
  const saved = saveTrial(db,{...exact, java:null, errorCode:'JAVA_INPUT_REJECTED', javaInputReason:'REQUEST_COUNT_MISMATCH'});
  assert.equal(saved.javaInputReason, 'REQUEST_COUNT_MISMATCH');
  assert.equal(saved.scored, true);
  const prior = saveTrial(db,{...exact, java:null, errorCode:'JAVA_INPUT_REJECTED'});
  assert.equal(prior.javaInputReason, null);
  assert.equal(prior.scored, true);
  const fake = saveTrial(db,{...exact, java:null, errorCode:'JAVA_INPUT_REJECTED', javaInputReason:'private'});
  assert.equal(fake.javaInputReason, null);
  const limited = saveTrial(db,{...exact, java:null, source:null, errorCode:'RATE_OR_QUOTA_LIMIT', httpStatus:429});
  assert.equal(limited.httpStatus, 429);
  assert.equal(limited.scored, false);
});
