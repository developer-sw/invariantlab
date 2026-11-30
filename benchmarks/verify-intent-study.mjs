import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { strictJson, summarize } from './summarize-intent-study.mjs';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');
const archive = await read('intent-firebase-study-20261130.json');
assert.equal(createHash('sha256').update(archive).digest('hex'),
  'e1842b10dbef51c1ea175f60de74d1e69083c2c171ced49a7a7d8550990366a2');
const study = strictJson(archive);
const corpus = await read('intent-corpus.json');
for (const [name, source] of Object.entries({
  corpus,
  extraction:await read('../experiments/stage05-firebase/extraction.mjs'),
  fullPrompt:await read('../experiments/stage05-firebase/cases.mjs'),
  fullModel:await read('../experiments/stage05-firebase/sdk.mjs')
})) {
  assert.equal(createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex'), study.hashes[name], name);
}
const summary = summarize(study, strictJson(corpus));
assert.deepEqual(summary, strictJson(await read('intent-firebase-summary-20261130.json')));
console.log('Verified frozen inputs, original browser export and reproducible summary of all ' +
  summary.overall.started + ' attempts.');
