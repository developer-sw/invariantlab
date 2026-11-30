import assert from 'node:assert/strict';
import test from 'node:test';
import { javaInputReason, JAVA_INPUT_REASONS } from './java-input-reason.mjs';

test('maps only complete Java error messages to evidence codes', () => {
  for (const [message, reason] of [
    ['Candidate request count differs from approval', 'REQUEST_COUNT_MISMATCH'],
    ['A blocked candidate must have zero requests and no assertions', 'BLOCKED_STATUS_PAYLOAD'],
    ['Expected a string for value', 'ASSERTION_VALUE_TYPE'],
    ['Unsupported assertion field or operator', 'UNSUPPORTED_FIELD_OR_OPERATOR'],
    ['Missing or oversized candidate', 'INPUT_SIZE_LIMIT']
  ]) {
    assert.equal(javaInputReason(JSON.stringify({error:message}), 'private-marker'), reason);
    assert.ok(JAVA_INPUT_REASONS.has(reason));
  }
  for (const body of [undefined, null, 'private-marker', {error:'Expected a string for value: private-marker'}, {error:['private-marker']}]) {
    assert.equal(javaInputReason(body, 'private-marker'), 'OTHER_INPUT_REJECTION');
  }
});

test('preserves ambiguity in Jackson strict rejection when JSON.parse accepts the input', () => {
  const body = {error:'Malformed candidate JSON, duplicate key or trailing content'};
  assert.equal(javaInputReason(body, '  ```json\n{"status":false}\n```'), 'MARKDOWN_FENCE');
  assert.equal(javaInputReason(body, '{"s":'), 'MALFORMED_JSON');
  assert.equal(javaInputReason(body, '{"s":1,"s":2}'), 'STRICT_JSON_REJECTED');
});

test('distinguishes top level and nested shape rejections without exposing fields', () => {
  const body = {error:'Missing or unexpected candidate fields'};
  assert.equal(javaInputReason(body, '{"private-field":"private-marker"}'), 'CANDIDATE_KEYS_OR_SHAPE');
  assert.equal(javaInputReason(body, '{"status":"READY","parallelRequests":20,"assertions":[{"private-field":1}]}'), 'ASSERTION_KEYS_OR_SHAPE');
});
