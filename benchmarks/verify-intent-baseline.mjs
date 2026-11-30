import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const load = file => readFile(new URL(file, import.meta.url));
const hashes = {
  'intent-corpus.json': '9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0',
  'firebase-runtime-20261130.json': '615ebca694578cb38b2536ca547fe85dca7d5a6c65a650fff2a3805b4d1bb68e',
  'firebase-inference-20261130.json': '9126b0e186a45c5a3c22cfbec4325f6a0ca7bf66dc4e2b46f5e8f7674c2f16a0',
  'firebase-cloud-text-rule-20261130.json': '6139a175fcf6c63465a0a111796a6e14aac870a2ced7e4ef685a5cf95cdeabe9',
  'firebase-hybrid-document-rule-20261130.json': '7b7c53d6bf429e047470bde048bd93fba0ea956c9d0103dbabfd8c8a412667be'
};
for (const [file, expected] of Object.entries(hashes)) {
  assert.equal(createHash('sha256').update(await load(file)).digest('hex'), expected, file);
}
const corpus = JSON.parse(await load('intent-corpus.json'));
for (const split of ['control', 'holdout']) {
  const labels = corpus.filter(row => row.split === split).map(row => row.expected).sort();
  assert.deepEqual(labels, ['AT_MOST_ONE', 'EXACTLY_ONE', 'NEEDS_CLARIFICATION', 'UNSUPPORTED']);
}
const { trials } = JSON.parse(await load('firebase-inference-20261130.json'));
assert.equal(trials.length, 16);
assert.equal(trials.filter(row => row.matched).length, 5);
assert.equal(trials.filter(row => row.java?.status === 'REJECTED_ORACLE').length, 2);
const rejections = trials.filter(row => row.errorCode === 'JAVA_INPUT_REJECTED');
assert.equal(rejections.length, 9);
assert.deepEqual(Object.fromEntries(Object.entries(Object.groupBy(rejections, row => row.javaInputReason ?? 'UNKNOWN'))
  .map(([reason, rows]) => [reason, rows.length])), {
  UNKNOWN: 2, INVALID_NUMERIC_LITERAL: 4, REQUEST_COUNT_MISMATCH: 2, INVALID_BOOLEAN_ASSERTION: 1
});
console.log('Verified the frozen 8-input corpus, four archived files and outcomes of all 16 trials.');
