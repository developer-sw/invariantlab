import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { makeExtractionModel, extractionPrompt } from './extraction.mjs';

const frozen = 'bbb2ce455fdb31c2b76315efd90c05d09681e8253f123750266b5bdb866ff288';
test('compact extraction uses the adapter frozen before holdout evaluation', async () => {
  const source = await readFile(new URL('./extraction.mjs', import.meta.url),'utf8');
  assert.equal(createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex'), frozen);
});

test('fixed instruction retains input literally and rejects missing or oversized text', () => {
  const sample = 'synthetic input';
  assert.ok(extractionPrompt(sample).endsWith('\nRequirement:\n' + sample));
  for (const invalid of [null, '', '   ', 'x'.repeat(3001)]) assert.throws(() => extractionPrompt(invalid));
});

test('compact SDK construction restricts modes and configures the same schema on both routes', () => {
  const bindings = { getGenerativeModel:(_,params) => params, InferenceMode:{
    ONLY_ON_DEVICE:'only_on_device', PREFER_ON_DEVICE:'prefer_on_device', ONLY_IN_CLOUD:'only_in_cloud'
  }};
  assert.throws(() => makeExtractionModel({},'OTHER',{bindings}));
  if (!globalThis.LanguageModel) assert.throws(() => makeExtractionModel({},'ONLY_ON_DEVICE',{bindings}), /unavailable/);
  const cloud = makeExtractionModel({},'ONLY_IN_CLOUD',{bindings});
  assert.equal(cloud.onDeviceParams,undefined);
  const signal = new AbortController().signal;
  const hybrid = makeExtractionModel({},'PREFER_ON_DEVICE',{bindings,signal});
  assert.equal(hybrid.onDeviceParams.createOptions.signal,signal);
  assert.deepEqual(hybrid.onDeviceParams.promptOptions.responseConstraint,cloud.inCloudParams.generationConfig.responseSchema);
  assert.deepEqual(cloud.inCloudParams.generationConfig.responseSchema.required,['scenario','policy','requests']);
});
